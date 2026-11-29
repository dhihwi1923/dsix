#!/usr/bin/env node
// Fetch Rogue 5.4.4, the non-free half of the bsd-games 2.17 tree.
//
//   node scripts/fetch-rogue.mjs [--force]
//
// Result (untracked, like upstream/bsdgames):
//   upstream/rogue      rogue/ from bsd-games-non-free 2.17, plus our patch
//
// The tarball is vendored in vendor/src/ (181 KB) and checked against the
// Debian non-free checksum, so the build works offline and gets exactly
// the tree that was tested.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const log = (m) => console.log('fetch-rogue: ' + m);
const force = process.argv.includes('--force');

const SRC = {
	name: 'rogue',
	file: 'vendor/src/bsdgames-nonfree_2.17.orig.tar.gz',
	sha256: '912a9253791ec9748dc49ab6cf7aacf417483c50ee04db57ed6d5dca110cb563',
	top: 'bsd-games-non-free-2.17',
	sub: 'rogue',
	patch: 'vendor/rogue/rogue-dsix.patch',
	marker: 'wasm has no fork',
};

const dst = path.join(root, 'upstream', SRC.name);
if (fs.existsSync(dst) && !force) {
	log('upstream/rogue already exists (--force to re-fetch)');
	process.exit(0);
}
const src = path.join(root, SRC.file);
if (!fs.existsSync(src)) {
	console.error('fetch-rogue: missing ' + SRC.file);
	process.exit(1);
}
const sum = crypto.createHash('sha256').update(fs.readFileSync(src)).digest('hex');
if (sum !== SRC.sha256) {
	console.error('fetch-rogue: ' + SRC.file + ' has the wrong checksum');
	process.exit(1);
}

fs.rmSync(dst, { recursive: true, force: true });
const tmp = path.join(root, 'upstream/.rogue-tmp');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
log('extracting ' + SRC.file);
execFileSync('tar', ['xzf', src, '-C', tmp], { stdio: 'inherit' });
fs.renameSync(path.join(tmp, SRC.top, SRC.sub), dst);
fs.rmSync(tmp, { recursive: true, force: true });

log('applying ' + SRC.patch);
try {
	execFileSync('patch', ['-p1', '-d', dst, '-i', path.join(root, SRC.patch),
		'--forward', '-r', '-', '-s'], { stdio: 'inherit' });
} catch (e) {
	console.error('fetch-rogue: the patch did not apply');
	process.exit(1);
}
log('upstream/rogue ready');
