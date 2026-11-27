#!/usr/bin/env node
// Fetch MicroPython at the pinned tag and install the DSIX port on top.
//
//   node scripts/fetch-micropython.mjs [--force]
//
// Result: upstream/micropython (untracked), patched, with
// ports/unix/variants/dsix and .../dsixjs in place.  Idempotent: an
// existing checkout with the right tag is left alone unless --force.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dest = path.join(root, 'upstream/micropython');
const vendored = path.join(root, 'vendor/micropython');
const MIRROR = process.env.MP_MIRROR ||
	'https://down.mxw.xx.kg/https://github.com/micropython/micropython.git';
const TAG = 'v1.26.1';
const force = process.argv.includes('--force');

const log = (m) => console.log('fetch-micropython: ' + m);

function copyTree(from, to) {
	fs.mkdirSync(to, { recursive: true });
	for (const e of fs.readdirSync(from, { withFileTypes: true })) {
		const a = path.join(from, e.name), b = path.join(to, e.name);
		if (e.isDirectory()) copyTree(a, b);
		else fs.copyFileSync(a, b);
	}
}

if (fs.existsSync(dest) && !force) {
	log('upstream/micropython already exists (use --force to re-clone)');
} else {
	fs.rmSync(dest, { recursive: true, force: true });
	fs.mkdirSync(path.dirname(dest), { recursive: true });
	log('cloning ' + TAG);
	execFileSync('git', ['clone', '--depth', '1', '--branch', TAG, MIRROR, dest],
		{ stdio: ['ignore', 'inherit', 'inherit'] });
}

// the patch is against a clean checkout; apply only if it is not there yet
const marker = 'import_name("dsix_tty_raw")';
const mphal = path.join(dest, 'ports/unix/unix_mphal.c');
if (fs.readFileSync(mphal, 'utf8').includes(marker)) {
	log('patch already applied');
} else {
	log('applying mphal.patch');
	execFileSync('git', ['apply', path.join(vendored, 'mphal.patch')], { cwd: dest, stdio: 'inherit' });
}

for (const v of ['dsix', 'dsixjs']) {
	const to = path.join(dest, 'ports/unix/variants', v);
	fs.rmSync(to, { recursive: true, force: true });
	copyTree(path.join(vendored, 'variants', v), to);
	log('installed variant ' + v);
}

const ver = execFileSync('git', ['describe', '--tags', '--always'], { cwd: dest, encoding: 'utf8' }).trim();
log('ready: ' + path.relative(root, dest) + ' at ' + ver);
