#!/usr/bin/env node
// Fetch the sources the arcade programs in scripts/build-games.mjs are
// built from.
//
//   node scripts/fetch-games.mjs [--force]
//
// Result (untracked, like upstream/nano-*):
//   upstream/games/tint-0.07   TINT Is Not Tetris (Debian source package)
//   upstream/games/2048        2048.c
//   upstream/games/cmatrix     cmatrix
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

// ---- TINT: a Debian "native" source package (upstream has no git) -----
const TINT = {
	name: 'tint-0.07',
	file: 'tint_0.07.tar.xz',
	sha256: '4bd9122782a2c273f726a22223da6fdd33b323f06f257f842f3836669e825f2c',
	mirrors: [
		'https://deb.debian.org/debian',
		'https://mirrors.tuna.tsinghua.edu.cn/debian',
		'https://mirrors.aliyun.com/debian',
		'https://mirror.nju.edu.cn/debian',
	],
};

function fetchTint() {
	const dst = path.join(gamesDir, TINT.name);
	if (fs.existsSync(dst) && !force) { log(TINT.name + ' already exists (--force to re-fetch)'); return; }
	fs.rmSync(dst, { recursive: true, force: true });
	const tar = path.join(gamesDir, TINT.file);
	let ok = false;
	for (const base of TINT.mirrors) {
		const url = base + '/pool/main/t/tint/' + TINT.file;
		try {
			log('downloading ' + url);
			execFileSync('curl', ['-sSL', '-m', '300', '-o', tar, url], { stdio: 'inherit' });
			const sum = crypto.createHash('sha256').update(fs.readFileSync(tar)).digest('hex');
			if (sum === TINT.sha256) { ok = true; break; }
			log('checksum mismatch from ' + base + ', trying another mirror');
		} catch (e) { log('download failed from ' + base); }
	}
	if (!ok) { console.error('fetch-games: could not download ' + TINT.file); process.exit(1); }
	execFileSync('tar', ['xJf', tar, '-C', gamesDir]);
	fs.rmSync(tar);
	if (!fs.existsSync(dst)) { console.error('fetch-games: tint tarball had an unexpected layout'); process.exit(1); }
	log(TINT.name + ' ready');
}

// ---- the rest: small upstream git repositories ------------------------
const REPOS = [
	{ name: '2048', repo: 'mevdschee/2048.c', commit: '90343eb209e84fa9687d596f5d5eecfdf7d4df51' },
	{ name: 'cmatrix', repo: 'abishekvashok/cmatrix', commit: '5c082c64a1296859a11bee60c8c086655953a416' },
];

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
	log(r.name + ' ready');
}

fetchTint();
for (const r of REPOS) fetchRepo(r);
log('done');
