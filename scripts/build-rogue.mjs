#!/usr/bin/env node
// Build Rogue 5.4.4 (the bsd-games non-free tree) as a wasm program.
//
//   node scripts/build-rogue.mjs [--no-pack]
//
// Rogue is a curses program that keeps a score file and a saved game in
// /var/games and the player's home directory.  It needs 24x80, which the
// terminal provides.  Two things do not survive wasm and are patched:
// the '!' shell escape (fork/exec) and a missing <time.h>/<fcntl.h>.
// See vendor/rogue/rogue-dsix.patch and docs/ROGUE.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileWasm, findWasiSdk } from './build-wasm.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tree = path.join(root, 'upstream/rogue');
const ncBuild = path.join(root, 'upstream/nc-build');
const buildDir = path.join(root, 'upstream/rogue-build');

export function buildRogue(outDir, log = () => {}) {
	const cc = findWasiSdk();
	if (!cc) { log('no wasi-sdk found, skipping rogue'); return 0; }
	if (!fs.existsSync(path.join(tree, 'main.c'))) {
		log('upstream/rogue missing (node scripts/fetch-rogue.mjs), skipped');
		return 0;
	}
	fs.mkdirSync(buildDir, { recursive: true });
	fs.mkdirSync(outDir, { recursive: true });

	// the tree ships pathnames.h.in and lets configure fill it in
	fs.writeFileSync(path.join(buildDir, 'pathnames.h'),
		'#define _PATH_SCOREFILE "/var/games/rogue.scores"\n');

	const srcs = fs.readdirSync(tree)
		.filter((f) => f.endsWith('.c'))
		.sort()
		.map((f) => path.join(tree, f));
	// bsd-games' own strlcpy: wasi-libc has none
	srcs.push(path.join(root, 'upstream/bsdgames/lib/strlcpy.c'));

	const { code, wasmSize } = compileWasm(cc, srcs, buildDir, {
		tag: 'rogue',
		includeDirs: [tree, buildDir, path.join(ncBuild, 'include')],
		libDirs: [path.join(ncBuild, 'lib')],
		defines: ['-DUNIX', '-D_GNU_SOURCE', '-D_WASI_EMULATED_SIGNAL', '-D_WASI_EMULATED_GETPID'],
		// machdep.c forgets <time.h> and <fcntl.h> on anything that is not
		// UNIX_SYSV; -include is enough, so the patch stays small
		cflags: ['-std=gnu89', '-Wno-everything', '-Wimplicit-function-declaration',
			'-Wint-conversion', '-Wreturn-type', '-Wformat',
			'-include', 'time.h', '-include', 'fcntl.h']
			.concat(process.env.ROGUE_CFLAGS ? process.env.ROGUE_CFLAGS.split(' ') : []),
		libs: ['-lncursesw', '-ltinfow', '-lwasi-emulated-signal',
			'-lwasi-emulated-getpid', '-lm'],
	});
	fs.writeFileSync(path.join(outDir, 'rogue'), code, { mode: 0o755 });
	log('rogue (wasm, ' + wasmSize + ' B)');
	return 1;
}

if (process.argv[1] && process.argv[1].endsWith('build-rogue.mjs')) {
	const out = process.argv[2] || path.join(root, 'dist/fs/usr/bin');
	const n = buildRogue(out, (m) => console.log('  ' + m));
	if (!n) process.exit(1);
}
