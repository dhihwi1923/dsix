#!/usr/bin/env node
// Build the three arcade programs that ship with DSIX.
//
//   node scripts/build-games.mjs [--no-pack] [--only=ttytris,2048]
//
// Each one is compiled straight to wasm32-wasip1 and wrapped in the DSIX
// host layer, the same way scripts/build-wasm.mjs does for src/c.  The
// curses games link against the ncurses that scripts/build-nano.mjs
// built (upstream/nc-build) -- wasi-libc has no terminal library.
//
// Requires upstream/games/* (see scripts/fetch-games.mjs).  Missing
// source trees are skipped, so a fresh checkout still builds.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileWasm, findWasiSdk } from './build-wasm.mjs';
import { packFs } from './pack-fs.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gamesDir = path.join(root, 'upstream/games');
const ncBuild = path.join(root, 'upstream/nc-build');
const buildDir = path.join(gamesDir, '.build');
const vgames = path.join(root, 'vendor/games');

const CURSES = {
	includeDirs: [path.join(ncBuild, 'include')],
	libDirs: [path.join(ncBuild, 'lib')],
	defines: ['-D_WASI_EMULATED_SIGNAL', '-D_WASI_EMULATED_GETPID'],
	libs: ['-lncursesw', '-ltinfow', '-lwasi-emulated-signal', '-lwasi-emulated-getpid'],
};

// dir is relative to upstream/games; files are relative to dir.
const GAMES = [
	{
		name: 'ttytris',
		version: '0af0d5c',
		dir: 'ttytris',
		files: ['src/main.c', 'src/engine.c', 'src/graphics.c', 'src/playfield.c',
			'src/tetromino.c', 'src/scoring.c', 'src/shuffle.c', 'src/timeutils.c'],
		// _GNU_SOURCE is what declares usleep(); ttytris also wants C11
		// initialisers (its arrays are indexed by enum)
		cflags: ['-std=c11', '-D_GNU_SOURCE', '-w'],
		...CURSES,
	},
	{
		name: '2048',
		version: '1.0',
		dir: '2048',
		files: ['2048.c'],
		cflags: ['-std=c99', '-w'],
		...CURSES,
	},
	{
		name: 'tt',
		version: '15.1',
		dir: 'tt-15.1',
		// the 1989 original: K&R C, own select() loop, high-score table
		files: ['tt.c', 'utils.c', 'screen.c', 'pieces3.c', 'pieces4.c',
			'pieces5.c', 'pieces7.c', 'game.c'],
		cflags: ['-std=gnu89', '-w'],
		...CURSES,
		// usleep() needs _GNU_SOURCE in wasi-libc; -std=gnu89 because the
		// program predates prototypes (implicit int declarations)
		defines: [...CURSES.defines, '-D_GNU_SOURCE'],
	},
	{
		name: 'cmatrix',
		version: '2.0',
		dir: 'cmatrix',
		files: ['cmatrix.c'],
		// cmatrix wants an autoconf config.h; vendor/games/cmatrix-config.h
		// is the handful of macros it actually tests, resolved for DSIX.
		cflags: ['-w', '-DEXCLUDE_CONFIG_H', '-include', path.join(vgames, 'cmatrix-config.h')],
		...CURSES,
	},
];

function haveNcurses() {
	return fs.existsSync(path.join(ncBuild, 'lib/libncursesw.a'));
}

// ncurses' "make install" would provide <ncurses.h>; an out-of-tree build
// only produces curses.h.  Programs include either name, so give them both.
function fixHeaders() {
	const inc = path.join(ncBuild, 'include');
	const nc = path.join(inc, 'ncurses.h');
	if (!fs.existsSync(path.join(inc, 'curses.h'))) return;
	if (fs.existsSync(nc)) return;
	try { fs.symlinkSync('curses.h', nc); } catch (e) { fs.copyFileSync(path.join(inc, 'curses.h'), nc); }
}

export function buildGames(outDir, log = () => {}, opts = {}) {
	const only = opts.only || null;
	const cc = findWasiSdk();
	if (!cc) { log('no wasi-sdk found, skipping games'); return 0; }
	if (!haveNcurses()) { log('ncurses is not built, skipping games'); return 0; }
	fixHeaders();
	fs.mkdirSync(buildDir, { recursive: true });
	fs.mkdirSync(outDir, { recursive: true });

	let n = 0;
	for (const g of GAMES) {
		if (only && !only.includes(g.name)) continue;
		const dir = path.join(gamesDir, g.dir);
		if (!fs.existsSync(dir)) {
			log(g.name + ': no source (node scripts/fetch-games.mjs), skipped');
			continue;
		}
		try {
			const { code, wasmSize } = compileWasm(cc, g.files.map((f) => path.join(dir, f)), buildDir, {
				tag: g.name,
				includeDirs: g.includeDirs,
				libDirs: g.libDirs,
				defines: g.defines,
				cflags: g.cflags,
				libs: g.libs,
			});
			fs.writeFileSync(path.join(outDir, g.name), code, { mode: 0o755 });
			log(g.name + ' ' + g.version + ' (wasm, ' + wasmSize + ' B)');
			n++;
		} catch (e) {
			// one broken game must not sink the build
			log(g.name + ' FAILED: ' + String(e && e.message ? e.message : e).split('\n')[0]);
			if (opts.strict) throw e;
		}
	}
	return n;
}

if (process.argv[1] && process.argv[1].endsWith('build-games.mjs')) {
	if (!fs.existsSync(path.join(root, 'dist'))) {
		console.error('build-games: build first (npm run build)');
		process.exit(1);
	}
	const onlyArg = process.argv.find((a) => a.startsWith('--only='));
	const only = onlyArg ? onlyArg.slice(7).split(',') : null;
	const n = buildGames(path.join(root, 'dist/fs/usr/bin'), (m) => console.log('  ' + m),
		{ only, strict: true });
	console.log('  ' + n + ' game(s)');
	if (!process.argv.includes('--no-pack'))
		packFs(path.join(root, 'dist'));
}
