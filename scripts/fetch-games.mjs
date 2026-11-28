#!/usr/bin/env node
// Fetch the sources the arcade programs in scripts/build-games.mjs are
// built from.
//
//   node scripts/fetch-games.mjs [--force]
//
// Result (untracked, like upstream/nano-*):
//   upstream/games/ttytris    Tetris in the terminal (m-bartlett/ttytris)
//   upstream/games/2048       2048.c
//   upstream/games/cmatrix    cmatrix
//
// GitHub is not reachable from this host directly, so clones go through a
// mirror; override with GITHUB_MIRROR (empty string = clone directly).
// Commits are pinned: the tree that was tested is the tree you get.

import { execFileSync } from 'node:child_process';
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
	if (r.patch) {
		const file = path.join(root, r.patch);
		if (r.marker && treeContains(dst, r.marker)) {
			log(r.name + ': ' + path.basename(r.patch) + ' already applied');
		} else {
			log(r.name + ': applying ' + r.patch);
			try {
				execFileSync('patch', ['-p1', '-d', dst, '-i', file, '--forward', '-r', '-', '-s'],
					{ stdio: 'inherit' });
			} catch (e) {
				console.error('fetch-games: ' + r.patch + ' did not apply');
				process.exit(1);
			}
		}
	}
	log(r.name + ' ready');
}

for (const r of REPOS) fetchRepo(r);
log('done');
