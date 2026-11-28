#!/usr/bin/env node
// Fetch the sources `less` (and therefore `more`) is built from.
//
//   node scripts/fetch-less.mjs [--force]
//
// Result (untracked, like upstream/nano-*):
//   upstream/less-668     less 668, patched for wasi (vendor/less)
//
// The release tarball is used rather than the git tree because it ships the
// generated `configure` and we have no autoconf here.  Debian's mirror is
// the copy that is reachable; the checksum pins it.

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LESS = {
	version: '668',
	file: 'less_668.orig.tar.gz',
	top: 'less-668',
	sha256: '2819f55564d86d542abbecafd82ff61e819a3eec967faa36cd3e68f1596a44b8',
	mirrors: [
		'https://deb.debian.org/debian',
		'https://mirrors.tuna.tsinghua.edu.cn/debian',
		'https://mirrors.aliyun.com/debian',
		'https://mirror.nju.edu.cn/debian',
	],
	patch: 'vendor/less/less-dsix.patch',
	marker: 'wasm has no setjmp',
};
const force = process.argv.includes('--force');
const log = (m) => console.log('fetch-less: ' + m);

const dst = path.join(root, 'upstream/' + LESS.top);

if (fs.existsSync(dst) && !force) {
	log('upstream/' + LESS.top + ' already exists (--force to re-fetch)');
} else {
	fs.rmSync(dst, { recursive: true, force: true });
	fs.mkdirSync(path.join(root, 'upstream'), { recursive: true });
	const tar = path.join(root, 'upstream/.less-tmp.tar.gz');
	let ok = false;
	for (const base of LESS.mirrors) {
		const url = base + '/pool/main/l/less/' + LESS.file;
		try {
			log('downloading ' + url);
			execFileSync('curl', ['-sSL', '-m', '300', '-o', tar, url], { stdio: 'inherit' });
			const sum = crypto.createHash('sha256').update(fs.readFileSync(tar)).digest('hex');
			if (sum === LESS.sha256) { ok = true; break; }
			log('checksum mismatch from ' + base + ', trying another mirror');
		} catch (e) { log('download failed from ' + base); }
	}
	if (!ok) { console.error('fetch-less: could not download ' + LESS.file); process.exit(1); }

	log('extracting');
	const tmp = path.join(root, 'upstream/.less-tmp');
	fs.rmSync(tmp, { recursive: true, force: true });
	fs.mkdirSync(tmp, { recursive: true });
	execFileSync('tar', ['xzf', tar, '-C', tmp], { stdio: 'inherit' });
	fs.renameSync(path.join(tmp, LESS.top), dst);
	fs.rmSync(tmp, { recursive: true, force: true });
	fs.rmSync(tar);
	// the tarball keeps read-only modes; patching needs to write
	execFileSync('chmod', ['-R', 'u+w', dst], { stdio: 'inherit' });
}

// ---- patch ----------------------------------------------------------
const patched = path.join(dst, 'os.c');
if (fs.existsSync(patched) && fs.readFileSync(patched, 'utf8').includes(LESS.marker)) {
	log('wasi patch already applied');
} else {
	log('applying ' + LESS.patch);
	try {
		execFileSync('patch', ['-p1', '-d', dst, '-i', path.join(root, LESS.patch),
			'--forward', '-r', '-', '-s'], { stdio: 'inherit' });
	} catch (e) {
		console.error('fetch-less: ' + LESS.patch + ' did not apply');
		process.exit(1);
	}
}

log('ready');
