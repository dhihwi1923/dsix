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

export function findEmcc() {
	if (process.env.EMCC) return process.env.EMCC;
	const candidates = [
		path.join(root, '../toolchain/emsdk/upstream/emscripten/emcc'),
		path.join(process.env.HOME || '', 'emsdk/upstream/emscripten/emcc'),
	];
	for (const c of candidates) if (fs.existsSync(c)) return c;
	const which = spawnSync('which', ['emcc'], { encoding: 'utf8' });
	return which.status === 0 ? which.stdout.trim() : null;
}

function compile(emcc, src, outDir) {
	const base = path.basename(src, '.c');
	const wasm = path.join(outDir, '.' + base + '.wasm');
	execFileSync(emcc, [
		src, '-O2',
		'-o', wasm,
		'-sSTANDALONE_WASM=1',
		'-sIMPORTED_MEMORY=1',
		'-sINITIAL_MEMORY=16777216',
		'-sALLOW_MEMORY_GROWTH=0',
		'-Wl,--export=__heap_base',
	], { stdio: ['ignore', 'ignore', 'pipe'] });

	const bin = fs.readFileSync(wasm);
	fs.rmSync(wasm);

	// the module's declared memory size, so the host can create it
	const mod = new WebAssembly.Module(bin);
	const imports = WebAssembly.Module.imports(mod).map((i) => i.name);
	const unknown = imports.filter((n) => !knownImports.has(n));
	if (unknown.length)
		throw new Error(base + ': host has no implementation for: ' + unknown.join(', '));

	let host = fs.readFileSync(hostTemplate, 'utf8');
	host = host.split('__HEAP_SIZE__').join('16777216');
	host = host.split('__WASM_B64__').join(JSON.stringify(bin.toString('base64')));
	return { name: base, code: host, wasmSize: bin.length };
}

// WASI functions the host implements (see src/runtime/wasm-host.js)
const knownImports = new Set([
	'memory', 'abort', 'emscripten_resize_heap',
	'args_sizes_get', 'args_get', 'environ_sizes_get', 'environ_get',
	'fd_write', 'fd_read', 'fd_close', 'fd_seek', 'fd_fdstat_get',
	'fd_fdstat_set_flags', 'fd_prestat_get', 'fd_prestat_dir_name',
	'path_open', 'path_unlink_file', 'path_create_directory',
	'path_remove_directory', 'path_filestat_get', 'fd_filestat_get',
	'clock_time_get', 'clock_res_get', 'random_get', 'proc_exit',
	'sched_yield', 'poll_oneoff',
]);

export function buildWasmPrograms(outDir, log = () => {}) {
	const emcc = findEmcc();
	if (!emcc) return 0;
	const srcDir = path.join(root, 'src/c');
	if (!fs.existsSync(srcDir)) return 0;
	let n = 0;
	for (const f of fs.readdirSync(srcDir).sort()) {
		if (!f.endsWith('.c')) continue;
		const { name, code, wasmSize } = compile(emcc, path.join(srcDir, f), root);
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
