#!/usr/bin/env node
// Fetch the sources the arcade programs in scripts/build-games.mjs are
// built from.
//
//   node scripts/fetch-games.mjs [--force]
//
// Result (untracked, like upstream/nano-*):
//   upstream/games/ttytris    Tetris in the terminal (m-bartlett/ttytris)
//   upstream/games/tt-15.1    tt -- the 1989 terminal Tetris (vendored tarball)
//   upstream/bsdgames         bsd-games 2.17, the classic BSD collection
//   upstream/games/2048       2048.c
//   upstream/games/cmatrix    cmatrix
//
// GitHub is not reachable from this host directly, so clones go through a
// mirror; override with GITHUB_MIRROR (empty string = clone directly).
// Commits are pinned: the tree that was tested is the tree you get.

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gamesDir = path.join(root, 'upstream/games');
const GH = process.env.GITHUB_MIRROR !== undefined
	? process.env.GITHUB_MIRROR
	: 'https://down.mxw.xx.kg/https://github.com';
const force = process.argv.includes('--force');
const log = (m) => console.log('fetch-games: ' + m);

fs.mkdirSync(gamesDir, { recursive: true });

const REPOS = [
	{
		name: 'ttytris', repo: 'm-bartlett/ttytris',
		commit: '0af0d5c7aa64ac6dba18f05a698d89ad2e7f016c',
		// 'q' does not quit upstream: it plays the game-over animation and
		// then keeps the loop running.  The patch makes it leave the loop.
		patch: 'vendor/games/ttytris-quit.patch',
		marker: 'so \'q\' did not quit',
	},
	{ name: '2048', repo: 'mevdschee/2048.c', commit: '90343eb209e84fa9687d596f5d5eecfdf7d4df51' },
	{ name: 'cmatrix', repo: 'abishekvashok/cmatrix', commit: '5c082c64a1296859a11bee60c8c086655953a416' },
];

/** Apply vendor/games/*.patch to a source tree, once. */
function applyPatch(dir, patchFile, marker) {
	if (!patchFile) return;
	if (marker && treeContains(dir, marker)) {
		log(path.basename(dir) + ': ' + path.basename(patchFile) + ' already applied');
		return;
	}
	log(path.basename(dir) + ': applying ' + patchFile);
	try {
		execFileSync('patch', ['-p1', '-d', dir, '-i', path.join(root, patchFile),
			'--forward', '-r', '-', '-s'], { stdio: 'inherit' });
	} catch (e) {
		console.error('fetch-games: ' + patchFile + ' did not apply');
		process.exit(1);
	}
}

// The bsd-games tarball unpacks as bsd-games-2.17/; keep the short name.
const BSDGAMES = {
	name: 'bsdgames',
	file: 'vendor/src/bsdgames_2.17.orig.tar.gz',
	sha256: '066f924aef6c1c5ea946f588e36f303021f5dfc093944738f025d8edbc6fff60',
	top: 'bsd-games-2.17',
	patches: [
		// gomoku's own getline() collides with POSIX getline()
		{ file: 'vendor/games/bsdgames-gomoku-getline.patch', marker: 'gomoku_getline' },
		// tetris used setjmp/longjmp for its SIGTSTP dance; wasm has none
		{ file: 'vendor/games/bsdgames-tetris-no-setjmp.patch', marker: 'wasm has no setjmp' },
	],
};

function fetchBsdgames() {
	const dst = path.join(root, 'upstream', BSDGAMES.name);
	if (fs.existsSync(dst) && !force) { log(BSDGAMES.name + ' already exists (--force to re-fetch)'); return; }
	fs.rmSync(dst, { recursive: true, force: true });
	const src = path.join(root, BSDGAMES.file);
	const sum = crypto.createHash('sha256').update(fs.readFileSync(src)).digest('hex');
	if (sum !== BSDGAMES.sha256) {
		console.error('fetch-games: ' + BSDGAMES.file + ' has the wrong checksum');
		process.exit(1);
	}
	log('extracting ' + BSDGAMES.file);
	const tmp = path.join(root, 'upstream/.bsdgames-tmp');
	fs.rmSync(tmp, { recursive: true, force: true });
	fs.mkdirSync(tmp, { recursive: true });
	execFileSync('tar', ['xzf', src, '-C', tmp], { stdio: 'inherit' });
	fs.renameSync(path.join(tmp, BSDGAMES.top), dst);
	fs.rmSync(tmp, { recursive: true, force: true });
	for (const p of BSDGAMES.patches) applyPatch(dst, p.file, p.marker);
	log(BSDGAMES.name + ' ready');
}

// ---- vendored tarballs ------------------------------------------------
// tt has no repository to pin: the tarball in the tree is the source of
// record (it came from the author, not from a mirror).
const TARBALLS = [
	{
		name: 'tt-15.1',
		file: 'vendor/src/tt-15.1.tar.gz',
		sha256: '523544242bc780167d4bd770c5b1b8550de6a29edd6dcfa11d2da4286509eb54',
		patch: 'vendor/games/tt-dsix.patch',
		marker: 'DSIX: /var/games',
	},
];

function fetchTarball(t) {
	const dst = path.join(gamesDir, t.name);
	if (fs.existsSync(dst) && !force) { log(t.name + ' already exists (--force to re-fetch)'); return; }
	fs.rmSync(dst, { recursive: true, force: true });
	const src = path.join(root, t.file);
	const sum = crypto.createHash('sha256').update(fs.readFileSync(src)).digest('hex');
	if (sum !== t.sha256) {
		console.error('fetch-games: ' + t.file + ' has the wrong checksum');
		process.exit(1);
	}
	log('extracting ' + t.file);
	execFileSync('tar', ['xzf', src, '-C', gamesDir], { stdio: 'inherit' });
	if (!fs.existsSync(dst)) {
		console.error('fetch-games: ' + t.file + ' had an unexpected layout');
		process.exit(1);
	}
	applyPatch(dst, t.patch, t.marker);
	log(t.name + ' ready');
}

/** Does any file under dir contain needle? (small trees only) */
function treeContains(dir, needle) {
	for (const name of fs.readdirSync(dir)) {
		if (name === '.git') continue;
		const full = path.join(dir, name);
		if (fs.statSync(full).isDirectory()) {
			if (treeContains(full, needle)) return true;
		} else if (name.endsWith('.c') || name.endsWith('.h')) {
			if (fs.readFileSync(full, 'utf8').indexOf(needle) >= 0) return true;
		}
	}
	return false;
}

function fetchRepo(r) {
	const dst = path.join(gamesDir, r.name);
	if (fs.existsSync(dst) && !force) { log(r.name + ' already exists (--force to re-clone)'); return; }
	fs.rmSync(dst, { recursive: true, force: true });
	const url = GH.replace(/\/$/, '') + '/' + r.repo + '.git';
	log('cloning ' + r.repo + ' @ ' + r.commit.slice(0, 8));
	try {
		// ask for the exact commit: GitHub serves arbitrary reachable SHAs
		execFileSync('git', ['init', '-q', dst], { stdio: 'inherit' });
		execFileSync('git', ['-C', dst, 'remote', 'add', 'origin', url], { stdio: 'inherit' });
		execFileSync('git', ['-C', dst, 'fetch', '-q', '--depth', '1', 'origin', r.commit],
			{ stdio: 'inherit' });
		execFileSync('git', ['-C', dst, 'checkout', '-q', 'FETCH_HEAD'], { stdio: 'inherit' });
	} catch (e) {
		log('pinned fetch of ' + r.name + ' failed, falling back to the default branch');
		fs.rmSync(dst, { recursive: true, force: true });
		execFileSync('git', ['clone', '-q', '--depth', '1', url, dst], { stdio: 'inherit' });
	}
	const head = execFileSync('git', ['-C', dst, 'rev-parse', 'HEAD']).toString().trim();
	if (head !== r.commit)
		log('WARNING: ' + r.name + ' is at ' + head.slice(0, 8) + ', not the tested ' + r.commit.slice(0, 8));
	fs.rmSync(path.join(dst, '.git'), { recursive: true, force: true });
	applyPatch(dst, r.patch, r.marker);
	log(r.name + ' ready');
}

for (const r of REPOS) fetchRepo(r);
for (const t of TARBALLS) fetchTarball(t);
fetchBsdgames();
log('done');
