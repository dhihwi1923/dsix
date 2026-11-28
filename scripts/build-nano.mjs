#!/usr/bin/env node
// Build GNU nano for DSIX: ncurses first (wasi-libc has no terminal
// library), then nano itself, then wrap the wasm module in the DSIX host
// layer and install it as /usr/bin/nano + /usr/bin/pico.
//
//   node scripts/build-nano.mjs [--no-pack] [--force-ncurses]
//
// Requires upstream/ (see scripts/fetch-nano.mjs).  Without it this is a
// silent no-op, so a fresh checkout still builds.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packFs } from './pack-fs.mjs';
import { knownImports } from './build-wasm.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NANO_VERSION = '8.7.1';
const nanoSrc = path.join(root, 'upstream/nano-' + NANO_VERSION);
const ncSrc = path.join(root, 'upstream/ncurses');
const compat = path.join(root, 'vendor/wasi-compat');
const compatSources = fs.readdirSync(compat).filter((f) => f.endsWith('.c')).sort()
	.map((f) => path.join(compat, f));
const shim = compatSources.join(' ');

const noPack = process.argv.includes('--no-pack');
const forceNcurses = process.argv.includes('--force-ncurses');
const log = (m) => console.log('  ' + m);

function findWasiSdk() {
	if (process.env.WASI_SDK)
		return path.join(process.env.WASI_SDK, 'bin/clang');
	const base = path.join(root, '../toolchain');
	if (!fs.existsSync(base)) return null;
	for (const d of fs.readdirSync(base)) {
		if (!d.startsWith('wasi-sdk')) continue;
		const clang = path.join(base, d, 'bin/clang');
		if (fs.existsSync(clang)) return clang;
	}
	return null;
}

export function buildNano(outDir, opts = {}) {
	const clang = findWasiSdk();
	if (!clang) { log("no wasi-sdk found, skipping nano"); return 0; }
	if (!fs.existsSync(nanoSrc) || !fs.existsSync(ncSrc)) {
		log('upstream/nano-* missing (run node scripts/fetch-nano.mjs), skipping nano');
		return 0;
	}

	const sdk = path.dirname(path.dirname(clang));
	const sysroot = path.join(sdk, 'share/wasi-sysroot');
	const ncBuild = path.join(root, 'upstream/nc-build');
	const nanoBuild = path.join(root, 'upstream/nano-build');
	const ncLib = path.join(ncBuild, 'lib');
	const ncInc = path.join(ncBuild, 'include');

	// ---- ncurses ------------------------------------------------------
	const haveLibs = fs.existsSync(path.join(ncLib, 'libncursesw.a')) &&
		fs.existsSync(path.join(ncLib, 'libtinfow.a'));
	if (!haveLibs || forceNcurses) {
		log('building ncurses');
		fs.rmSync(ncBuild, { recursive: true, force: true });
		fs.mkdirSync(ncBuild, { recursive: true });

		const env = Object.assign({}, process.env, {
			CC: clang,
			CFLAGS: '-Os -D_WASI_EMULATED_SIGNAL -I' + path.join(compat, 'include'),
			CPPFLAGS: '-I' + path.join(compat, 'include'),
			LDFLAGS: '--sysroot=' + sysroot,
			// no shim sources here: configure's feature probes link
			// conftest against LIBS, and our .c files do not build in
			// that bare context (they need -D_WASI_EMULATED_SIGNAL
			// -I<compat>, which CFLAGS has, but the probes are picky).
			// ncurses itself needs no termios at link time; only the
			// progs that pull tty_settings.o do, and those are skipped.
			LIBS: '-lwasi-emulated-signal',
			AR: path.join(sdk, 'bin/llvm-ar'),
			RANLIB: path.join(sdk, 'bin/llvm-ranlib'),
			BUILD_CC: 'gcc', BUILD_CPP: 'gcc -E', BUILD_CCLD: 'gcc',
			// cross-compiling: configure must not run its probes
			ac_cv_func_setitimer: 'no',
			ac_cv_header_sgtty_h: 'no',
			ac_cv_header_sys_ioctl_h: 'yes',
			ac_cv_header_termios_h: 'yes',
			ac_cv_func_ioctl: 'yes',
			ac_cv_func_sigaction: 'yes',
			ac_cv_func_sigprocmask: 'yes',
			ac_cv_func_sigemptyset: 'yes',
			ac_cv_type_sigset_t: 'yes',
			gl_cv_type_sigset_t: 'yes',
			ac_cv_func_tcgetattr: 'yes',
			ac_cv_func_tcsetattr: 'yes',
			ac_cv_func_tcflush: 'yes',
			ac_cv_func_tcdrain: 'yes',
			ac_cv_func_tcsendbreak: 'yes',
			ac_cv_func_cfgetospeed: 'yes',
			ac_cv_func_cfsetospeed: 'yes',
			ac_cv_func_cfgetispeed: 'yes',
			ac_cv_func_cfsetispeed: 'yes',
			ac_cv_func_cfmakeraw: 'yes',
			cf_cv_have_tcgetattr: 'yes',
		});
		const run = (args, cwd, allowFail) => {
			try {
				execFileSync(args[0], args.slice(1), { cwd, env, stdio: ['ignore', 'ignore', 'pipe'] });
			} catch (e) {
				if (!allowFail) {
					if (e.stderr) console.error(String(e.stderr).slice(-2000));
					throw e;
				}
			}
		};
		run([path.join(ncSrc, 'configure'),
			'--host=wasm32-wasip1', '--build=x86_64-linux-gnu',
			'--prefix=' + path.join(root, 'upstream/nc-prefix'),
			'--without-shared', '--with-normal', '--without-cxx', '--without-cxx-binding',
			'--without-ada', '--without-manpages', '--with-progs', '--without-tests',
			'--disable-db-install', '--without-debug', '--enable-widec', '--disable-pc-files',
			// terminfo compiled into the library: there is no
			// /usr/share/terminfo inside the browser filesystem
			'--with-fallbacks=xterm-256color,xterm,vt100,ansi,linux,dumb',
			'--with-termlib'], ncBuild);
		// progs (tic/clear/tabs) fail to link -- ncurses passes
		// "-static -dynamic" -- and we do not need them; fallback.c is
		// generated inside ncurses/ before that point
		run(['make', '-j4'], ncBuild, true);
		if (!haveLibs && !fs.existsSync(path.join(ncLib, 'libncursesw.a'))) {
			throw new Error('ncurses did not build (see upstream/nc-build)');
		}
	}
	// nano's Makefile links -ltinfo / -lncurses; we only built the wide
	// variants, so point the narrow names at them
	for (const [link, target] of [['libtinfo.a', 'libtinfow.a'],
		['libncurses.a', 'libncursesw.a']]) {
		const lp = path.join(ncLib, link);
		try { fs.unlinkSync(lp); } catch (e) {}
		fs.symlinkSync(target, lp);
	}

	// ---- nano ---------------------------------------------------------
	log('building nano');
	fs.rmSync(nanoBuild, { recursive: true, force: true });
	fs.mkdirSync(nanoBuild, { recursive: true });

	const nanoEnv = Object.assign({}, process.env, {
		CC: clang,
		CFLAGS: '-Os -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_GETPID -I' +
			path.join(compat, 'include') + ' -I' + ncInc,
		CPPFLAGS: '-I' + path.join(compat, 'include') + ' -I' + ncInc,
		LDFLAGS: '--sysroot=' + sysroot + ' -L' + ncLib,
		LIBS: '-lncursesw -ltinfow -lwasi-emulated-signal -lwasi-emulated-getpid ' + shim,
		AR: path.join(sdk, 'bin/llvm-ar'),
		RANLIB: path.join(sdk, 'bin/llvm-ranlib'),
		ac_cv_header_sgtty_h: 'no',
		ac_cv_header_termios_h: 'yes',
		ac_cv_func_tcgetattr: 'yes',
		ac_cv_func_tcsetattr: 'yes',
		ac_cv_func_cfgetospeed: 'yes',
		ac_cv_func_cfsetospeed: 'yes',
		ac_cv_func_cfgetispeed: 'yes',
		ac_cv_func_cfsetispeed: 'yes',
		ac_cv_func_tcflush: 'yes',
		ac_cv_func_tcdrain: 'yes',
		ac_cv_func_sigaction: 'yes',
		ac_cv_func_sigprocmask: 'yes',
		ac_cv_func_sigemptyset: 'yes',
		gl_cv_type_sigset_t: 'yes',
	});
	const runNano = (args, allowFail) => {
		try {
			execFileSync(args[0], args.slice(1), { cwd: nanoBuild, env: nanoEnv, stdio: ['ignore', 'ignore', 'pipe'] });
		} catch (e) {
			if (!allowFail) {
				if (e.stderr) console.error(String(e.stderr).slice(-2000));
				throw e;
			}
		}
	};
	// the speller/linter/formatter fork external commands, which WASI
	// cannot do; everything else is kept
	runNano([path.join(nanoSrc, 'configure'),
		'--host=wasm32-wasip1', '--build=x86_64-linux-gnu',
		'--disable-nls', '--disable-libmagic', '--disable-rpath',
		'--disable-speller', '--disable-linter', '--disable-formatter',
		'--disable-dependency-tracking',
		'--enable-utf8', '--enable-color', '--enable-multibuffer', '--enable-nanorc',
		'--sysconfdir=/etc', '--prefix=/usr']);
	runNano(['make', '-j4']);

	const binary = path.join(nanoBuild, 'src/nano');
	if (!fs.existsSync(binary))
		throw new Error('nano did not build (see upstream/nano-build)');

	// ---- wrap and install --------------------------------------------
	const stripped = path.join(root, 'upstream/nano.stripped.wasm');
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
		throw new Error('nano needs imports the host lacks: ' + unknown.join(', '));

	let host = fs.readFileSync(path.join(root, 'src/runtime/wasm-host.js'), 'utf8');
	const code = host.split('__WASM_B64__').join(JSON.stringify(bin.toString('base64')));

	fs.mkdirSync(path.join(outDir, 'fs/usr/bin'), { recursive: true });
	for (const name of ['nano', 'pico']) {
		const file = path.join(outDir, 'fs/usr/bin', name);
		fs.writeFileSync(file, code);
		fs.chmodSync(file, 0o755);
	}
	log('nano ' + NANO_VERSION + ' (wasm, ' + bin.length + ' B), installed as nano + pico');

	if (!noPack)
		packFs(outDir);
	return 1;
}

if (process.argv[1] && process.argv[1].endsWith('build-nano.mjs')) {
	const out = path.join(root, 'dist');
	if (!fs.existsSync(out)) {
		console.error('build-nano: build first (npm run build)');
		process.exit(1);
	}
	buildNano(out, {});
}
