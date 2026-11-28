#!/usr/bin/env node
// Fetch the sources nano is built from.
//
//   node scripts/fetch-nano.mjs [--force]
//
// Result (both untracked, like upstream/micropython):
//   upstream/nano-8.7.1   GNU nano, patched for wasi (vendor/nano)
//   upstream/ncurses      ncurses at v6.4 (the terminal library nano
//                         links against; wasi-libc has none)
//
// Idempotent: an existing checkout with the right version is left alone
// unless --force.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NANO_VERSION = '8.7.1';
const NCURSES_TAG = 'v6.4';
const NANO_URL = `https://www.nano-editor.org/dist/v8/nano-${NANO_VERSION}.tar.xz`;
const NCURSES_MIRROR = process.env.NCURSES_MIRROR ||
	'https://down.mxw.xx.kg/https://github.com/mirror/ncurses.git';
const force = process.argv.includes('--force');

const nanoDir = path.join(root, 'upstream/nano-' + NANO_VERSION);
const ncDir = path.join(root, 'upstream/ncurses');
const patchFile = path.join(root, 'vendor/nano/nano-wasi.patch');
const log = (m) => console.log('fetch-nano: ' + m);

// ---- nano -----------------------------------------------------------
if (fs.existsSync(nanoDir) && !force) {
	log('upstream/nano-' + NANO_VERSION + ' already exists (--force to re-fetch)');
} else {
	fs.rmSync(nanoDir, { recursive: true, force: true });
	fs.mkdirSync(path.join(root, 'upstream'), { recursive: true });
	const tar = path.join(root, 'upstream/nano.tar.xz');
	if (!fs.existsSync(tar)) {
		log('downloading nano ' + NANO_VERSION);
		execFileSync('curl', ['-sS', '-m', '600', '-o', tar, NANO_URL], { stdio: 'inherit' });
	}
	log('extracting');
	execFileSync('tar', ['-xJf', tar, '-C', path.join(root, 'upstream')]);
}

// ---- patch ----------------------------------------------------------
const patched = path.join(nanoDir, 'lib/getdtablesize.c');
if (fs.existsSync(patched) && fs.readFileSync(patched, 'utf8').includes('__wasi__')) {
	log('wasi patch already applied');
} else {
	log('applying vendor/nano/nano-wasi.patch');
	try {
		execFileSync('patch', ['-p1', '-d', nanoDir, '-i', patchFile, '--forward', '-r', '-', '-s'],
			{ stdio: 'inherit' });
	} catch (e) {
		console.error('fetch-nano: the wasi patch did not apply (see upstream/nano-' + NANO_VERSION + ')');
		process.exit(1);
	}
}

// ---- ncurses --------------------------------------------------------
if (fs.existsSync(ncDir) && !force) {
	log('upstream/ncurses already exists (--force to re-clone)');
} else {
	fs.rmSync(ncDir, { recursive: true, force: true });
	log('cloning ncurses ' + NCURSES_TAG);
	execFileSync('git', ['clone', '--depth', '1', '--branch', NCURSES_TAG, NCURSES_MIRROR, ncDir],
		{ stdio: 'inherit' });
}

log('ready');
