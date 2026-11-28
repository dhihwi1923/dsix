#!/usr/bin/env node
// Build less -- and therefore more, which is the same program under the
// name it checks at startup -- for DSIX.
//
//   node scripts/build-less.mjs [--no-pack]
//
// less is the first real autotools port here: it needs ncurses (terminfo,
// termcap emulation), the wasi termios shim, and a setjmp-free build.  Its
// configure probes link conftest programs, so the shims have to be a real
// library rather than loose .c files (LIBS is also used when linking the
// program itself).
//
// Requires upstream/less-668 (see scripts/fetch-less.mjs) and the ncurses
// that scripts/build-nano.mjs builds.  Without either this is a no-op.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findWasiSdk, knownImports } from './build-wasm.mjs';
import { packFs } from './pack-fs.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'upstream/less-668');
const build = path.join(root, 'upstream/less-build');
const compatDir = path.join(root, 'vendor/wasi-compat');
const ncBuild = path.join(root, 'upstream/nc-build');
const log = (m) => console.log('  ' + m);

/** Compile the wasi shims into libdsixcompat.a (configure links against it). */
function buildCompat(clang, sdk) {
	const dir = path.join(build, 'compat');
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(dir, { recursive: true });
	const srcs = fs.readdirSync(compatDir).filter((f) => f.endsWith('.c')).sort();
	for (const f of srcs) {
		execFileSync(clang, [
			'-c', '-Os', '-D_GNU_SOURCE', '-D_WASI_EMULATED_SIGNAL', '-D_WASI_EMULATED_GETPID',
			'-I' + path.join(compatDir, 'include'),
			'--sysroot=' + path.join(sdk, 'share/wasi-sysroot'),
			'-o', path.join(dir, f.replace(/\.c$/, '.o')),
			path.join(compatDir, f),
		], { stdio: ['ignore', 'ignore', 'pipe'] });
	}
	execFileSync(path.join(sdk, 'bin/llvm-ar'),
		['rcs', path.join(dir, 'libdsixcompat.a'),
			...srcs.map((f) => path.join(dir, f.replace(/\.c$/, '.o')))],
		{ stdio: 'inherit' });
	return dir;
}

export function buildLess(outDir, opts = {}) {
	const clang = findWasiSdk();
	if (!clang) { log('no wasi-sdk found, skipping less'); return 0; }
	if (!fs.existsSync(path.join(src, 'configure'))) {
		log('upstream/less-668 missing (node scripts/fetch-less.mjs), skipping');
		return 0;
	}
	if (!fs.existsSync(path.join(ncBuild, 'lib/libncursesw.a'))) {
		log('ncurses is not built, skipping less');
		return 0;
	}
	const sdk = path.dirname(path.dirname(clang));
	const compatInc = path.join(compatDir, 'include');
	const ncInc = path.join(ncBuild, 'include');
	const ncLib = path.join(ncBuild, 'lib');

	log('building less');
	fs.rmSync(build, { recursive: true, force: true });
	fs.mkdirSync(build, { recursive: true });
	const compatLib = buildCompat(clang, sdk);

	const includeFlags = ['-I' + compatInc, '-I' + ncInc];
	const cflags = ['-Os', '-D_GNU_SOURCE', '-D_WASI_EMULATED_SIGNAL',
		'-D_WASI_EMULATED_GETPID',
		// less wants system(3)/popen(3); the shim answers ENOSYS, and
		// HAVE_SYSTEM keeps lsystem() in the link
		'-DHAVE_SYSTEM=1', '-I.', ...includeFlags];
	const libs = ['-lwasi-emulated-signal', '-lwasi-emulated-getpid',
		'-lncursesw', '-ltinfow', '-ldsixcompat'];

	const env = Object.assign({}, process.env, {
		CC: clang,
		AR: path.join(sdk, 'bin/llvm-ar'),
		RANLIB: path.join(sdk, 'bin/llvm-ranlib'),
		CFLAGS: cflags.join(' '),
		CPPFLAGS: includeFlags.join(' '),
		LDFLAGS: '--sysroot=' + path.join(sdk, 'share/wasi-sysroot') +
			' -L' + ncLib + ' -L' + compatLib,
		LIBS: libs.join(' '),
	});
	const run = (args, allowFail) => {
		try {
			execFileSync(args[0], args.slice(1), { cwd: build, env, stdio: ['ignore', 'ignore', 'pipe'] });
		} catch (e) {
			if (!allowFail) {
				if (e.stderr) console.error(String(e.stderr).slice(-2000));
				throw e;
			}
		}
	};

	run([path.join(src, 'configure'),
		'--host=wasm32-wasip1', '--build=x86_64-linux-gnu',
		'--prefix=/usr', '--sysconfdir=/etc', '--with-regex=posix']);
	// the Makefile's own CFLAGS (from configure) win over the environment,
	// so they are passed again on the command line
	run(['make', '-j4', 'less',
		'CFLAGS=' + cflags.join(' '),
		'LIBS=' + libs.join(' ')]);

	const binary = path.join(build, 'less');
	if (!fs.existsSync(binary))
		throw new Error('less did not build (see upstream/less-build)');

	const stripped = path.join(root, 'upstream/less.stripped.wasm');
	fs.copyFileSync(binary, stripped);
	try {
		execFileSync(path.join(sdk, 'bin/llvm-strip'), [stripped], { stdio: 'ignore' });
	} catch (e) {
		log('llvm-strip unavailable, keeping symbols');
	}
	const bin = fs.readFileSync(stripped);
	const mod = new WebAssembly.Module(bin);
	const imports = WebAssembly.Module.imports(mod).map((i) => i.name);
	const unknown = imports.filter((n) => !knownImports.has(n));
	if (unknown.length)
		throw new Error('less needs imports the host lacks: ' + unknown.join(', '));

	let host = fs.readFileSync(path.join(root, 'src/runtime/wasm-host.js'), 'utf8');
	const code = host.split('__WASM_B64__').join(JSON.stringify(bin.toString('base64')));

	fs.mkdirSync(outDir, { recursive: true });
	// the same program answers to both names: less checks argv[0] and
	// switches to "more" behaviour when it is invoked as more
	for (const name of ['less', 'more']) {
		const file = path.join(outDir, name);
		fs.writeFileSync(file, code, { mode: 0o755 });
	}
	log('less 668 (wasm, ' + bin.length + ' B), installed as less + more');

	if (!opts.noPack)
		packFs(path.join(root, 'dist'));
	return 1;
}

if (process.argv[1] && process.argv[1].endsWith('build-less.mjs')) {
	if (!fs.existsSync(path.join(root, 'dist'))) {
		console.error('build-less: build first (npm run build)');
		process.exit(1);
	}
	buildLess(path.join(root, 'dist/fs/usr/bin'),
		{ noPack: process.argv.includes('--no-pack') });
}
