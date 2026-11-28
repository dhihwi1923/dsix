#!/usr/bin/env node
// Compile C to *real* WebAssembly (not wasm2js) for the system.
//
//   emcc x.c -O2 -o x.wasm -sSTANDALONE_WASM=1 -sIMPORTED_MEMORY=1 ...
//
// The module imports WASI functions; src/runtime/wasm-host.js supplies
// them from the kernel's blocking syscall channel.  The module's private
// memory is not shared, so the host stages syscall buffers through a
// 64 KiB SharedArrayBuffer instead (a shared memory import would require
// rebuilding the whole sysroot with atomics).
//
// Output is a single self-contained JS file, exactly like build-c.mjs.

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hostTemplate = path.join(root, 'src/runtime/wasm-host.js');

export function findWasiSdk() {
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

const compatDir = path.join(root, 'vendor/wasi-compat');
// every C program links the DSIX termios/ioctl shim: wasi-libc has no
// <termios.h> at all, and a program may `#include <termios.h>` deep in a
// dependency (ncurses does).  Two kilobytes, no surprises.
const compatSrc = fs.readdirSync(compatDir)
	.filter((f) => f.endsWith('.c'))
	.sort()
	.map((f) => path.join(compatDir, f));

// Compile C sources into a wasm binary and wrap it in the DSIX host
// layer.  `sources` are linked together with the termios/ioctl shim;
// `opts` lets a caller add include/library directories and flags (the
// games link ncurses, which lives outside the sysroot).
export function compileWasm(cc, sources, workDir, opts = {}) {
	const tag = opts.tag || path.basename(sources[0], '.c');
	const wasm = path.join(workDir, '.' + tag + '.wasm');
	const inc = opts.includeDirs || [];
	const lib = opts.libDirs || [];
	execFileSync(cc, [
		...sources, ...compatSrc, '-Os',
		'-I', path.join(compatDir, 'include'),
		...inc.flatMap((d) => ['-I', d]),
		...(opts.defines || []),
		...(opts.cflags || []),
		'-o', wasm,
		'-Wl,--strip-all',
		'--sysroot=' + path.join(path.dirname(path.dirname(cc)), 'share/wasi-sysroot'),
		...lib.flatMap((d) => ['-L', d]),
		...(opts.libs || []),
	], { stdio: ['ignore', 'ignore', 'pipe'], maxBuffer: 1 << 26 });
	return wrapBinary(fs.readFileSync(wasm), tag, wasm);
}

// Reject a module the host cannot serve before it ever reaches a browser:
// a missing import shows up as a page that boots and then fails to exec.
function wrapBinary(bin, name, wasmPath) {
	if (wasmPath) fs.rmSync(wasmPath);
	const mod = new WebAssembly.Module(bin);
	const exports = WebAssembly.Module.exports(mod).map((e) => e.name);
	if (!exports.includes('memory') || !exports.includes('_start'))
		throw new Error(name + ': wasm must export memory and _start; got ' + exports.join(','));
	const imports = WebAssembly.Module.imports(mod).map((i) => i.name);
	const unknown = imports.filter((n) => !knownImports.has(n));
	if (unknown.length)
		throw new Error(name + ': host has no implementation for: ' + unknown.join(', '));

	let host = fs.readFileSync(hostTemplate, 'utf8');
	host = host.split('__WASM_B64__').join(JSON.stringify(bin.toString('base64')));
	return { name, code: host, wasmSize: bin.length };
}

function compile(emcc, src, outDir, isCxx = false) {
	const base = path.basename(src, '.c');
	return compileWasm(emcc, [src], outDir,
		{ tag: base, cflags: isCxx ? ['-fno-exceptions'] : [] });
}

// WASI functions the host implements (see src/runtime/wasm-host.js)
export const knownImports = new Set([
	'memory', 'abort', 'emscripten_resize_heap',
	'args_sizes_get', 'args_get', 'environ_sizes_get', 'environ_get',
	'fd_write', 'fd_read', 'fd_close', 'fd_seek', 'fd_fdstat_get',
	'fd_fdstat_set_flags', 'fd_prestat_get', 'fd_prestat_dir_name',
	'path_open', 'path_unlink_file', 'path_create_directory', 'fd_readdir',
	'path_remove_directory', 'path_filestat_get', 'fd_filestat_get',
	'clock_time_get', 'clock_res_get', 'random_get', 'proc_exit',
	'sched_yield', 'poll_oneoff',
	// added for MicroPython
	'fd_sync', 'path_rename', 'path_readlink', 'dsix_tty_raw',
	'fd_filestat_set_times',
	'dsix_getcwd', 'dsix_chdir', 'dsix_interrupt',
	'dsix_winsize', 'dsix_termios',
]);

export function buildWasmPrograms(outDir, log = () => {}) {
	const emcc = findWasiSdk();
	if (!emcc) { log("no wasi-sdk found, skipping wasm programs"); return 0; }
	const srcDir = path.join(root, 'src/c');
	if (!fs.existsSync(srcDir)) return 0;
	let n = 0;
	for (const f of fs.readdirSync(srcDir).sort()) {
		if (!/\.(c|cc|cpp|cxx)$/.test(f)) continue;
		const src = path.join(srcDir, f);
		const isCxx = /\.(cc|cpp|cxx)$/.test(f);
		const cc = isCxx ? emcc.replace(/clang$/, 'clang++') : emcc;
		const { name, code, wasmSize } = compile(cc, src, root, isCxx);
		let installAs = name + '-w';
		fs.writeFileSync(path.join(outDir, installAs), code, { mode: 0o755 });
		log(installAs + ' (wasm, ' + wasmSize + ' B)');
		n++;
	}
	return n;
}

if (process.argv[1] && process.argv[1].endsWith('build-wasm.mjs')) {
	const out = process.argv[2];
	if (!out) {
		console.error('usage: build-wasm.mjs <output-dir>');
		process.exit(2);
	}
	const n = buildWasmPrograms(out, (m) => console.log('  ' + m));
	console.log(`  ${n} wasm program(s)`);
}
