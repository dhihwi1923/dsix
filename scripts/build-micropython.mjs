#!/usr/bin/env node
// Build MicroPython for DSIX.
//
//   node scripts/build-micropython.mjs           both artifacts
//   node scripts/build-micropython.mjs --wasm    only micropython-w
//   node scripts/build-micropython.mjs --js      only micropython
//
// Sources live in upstream/micropython (see scripts/fetch-micropython.mjs).
// Two ports of the same tree are built:
//
//   micropython-w  wasi-sdk, real WebAssembly, wrapped with the WASI host
//   micropython    Emscripten, JavaScript (wasm2js), wrapped with the C host
//
// Both expect the kernel's blocking syscall channel, so they need
// SharedArrayBuffer like every other compiled program.

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findWasiSdk, knownImports } from './build-wasm.mjs';
import { findEmcc } from './build-c.mjs';
import { packFs } from './pack-fs.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'upstream/micropython');
const port = path.join(src, 'ports/unix');
const dist = path.join(root, 'dist');
const binDir = path.join(dist, 'fs/usr/bin');

const args = process.argv.slice(2);
// The JavaScript (wasm2js) build is opt-in: it compiles and installs, but
// the Emscripten runtime asserts at startup, so it is not part of the
// default image yet.  See docs/MICROPYTHON.md.
const wantWasm = !args.includes('--js');
const wantJs = args.includes('--js') && !args.includes('--wasm');

function fail(msg) {
	console.error('micropython: ' + msg);
	process.exit(1);
}

if (!fs.existsSync(port))
	fail('upstream/micropython is missing — run `node scripts/fetch-micropython.mjs`');
if (!fs.existsSync(binDir))
	fail('dist/ is not built yet — run `npm run build` first');

function make(variant) {
	// GNU binutils cannot inspect wasm, and --cref is a GNU ld option
	execFileSync('make', [
		'-C', port, 'VARIANT=' + variant, '-j8',
		'LDFLAGS_ARCH=', 'STRIP=true', 'SIZE=true',
	], { stdio: ['ignore', 'ignore', 'inherit'] });
	const out = path.join(port, 'build-' + variant, 'micropython');
	if (!fs.existsSync(out))
		fail('build produced no binary for variant ' + variant);
	return out;
}

function installInIndex(name) {
	const idxPath = path.join(dist, 'fs/index.json');
	const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
	idx.usr = idx.usr || {};
	idx.usr.bin = idx.usr.bin || {};
	idx.usr.bin[name] = null;
	fs.writeFileSync(idxPath, JSON.stringify(idx));
}

function install(name, code) {
	fs.writeFileSync(path.join(binDir, name), code, { mode: 0o755 });
	installInIndex(name);
}

// --------------------------------------------------------------- real wasm
function buildWasm() {
	const clang = findWasiSdk();
	if (!clang)
		fail('no wasi-sdk found (set WASI_SDK=/path/to/wasi-sdk)');
	const bin = make('dsix');
	const strip = path.join(path.dirname(clang), 'llvm-strip');
	const stripped = path.join(port, 'build-dsix/micropython.stripped.wasm');
	execFileSync(strip, ['--strip-all', bin, '-o', stripped], { stdio: 'inherit' });
	const bytes = fs.readFileSync(stripped);
	fs.rmSync(stripped);

	const mod = new WebAssembly.Module(bytes);
	const missing = WebAssembly.Module.imports(mod)
		.map((i) => i.name)
		.filter((n) => !knownImports.has(n) && n !== 'dsix_tty_raw');
	const exports = WebAssembly.Module.exports(mod).map((e) => e.name);
	if (!exports.includes('memory') || !exports.includes('_start'))
		fail('wasm must export memory and _start, got: ' + exports.join(', '));
	if (missing.length)
		fail('host has no implementation for: ' + missing.join(', '));

	const host = fs.readFileSync(path.join(root, 'src/runtime/wasm-host.js'), 'utf8')
		.split('__WASM_B64__').join(JSON.stringify(bytes.toString('base64')));
	install('micropython-w', host);
	console.log('  micropython-w (wasm, ' + bytes.length + ' B)');
}

// ------------------------------------------------------------- JavaScript
function buildJs() {
	const emcc = findEmcc();
	if (!emcc) fail('no emcc found (set EMCC=/path/to/emcc)');
	const out = make('dsixjs');
	let js = fs.readFileSync(out, 'utf8');

	// 1. the module's memory becomes the shared heap the kernel can see
	const mem = js.match(/var buffer = new ArrayBuffer\((\d+)\);/);
	if (!mem) fail('cannot find the module memory allocation');
	const heapSize = +mem[1];
	js = js.replace(mem[0], 'var buffer = self.__browsixHeap;');

	// 2. syscalls we implement are taken from the host layer; the rest
	//    (memcpy, math, the longjmp helper) keep their Emscripten bodies
	const harness = fs.readFileSync(path.join(root, 'src/runtime/browsix-wasi.js'), 'utf8');
	const implemented = new Set(
		[...harness.matchAll(/^\s*wasi\.([A-Za-z0-9_]+) = /gm)].map((m) => m[1]));
	const imports = js.match(/var wasmImports = \{[\s\S]*?\n\};/);
	if (!imports) fail('cannot find the wasmImports table');
	let table = imports[0];
	for (const n of implemented) {
		const re = new RegExp('^(\\s*' + n.replace(/\$/g, '\\$') + ':)\\s*[A-Za-z0-9_$.]+', 'm');
		if (re.test(table))
			table = table.replace(re, '$1 self.__browsix_wasi.' + n);
	}
	js = js.replace(imports[0], table);

	// 3. do not run at load time: the kernel sends argv after the worker
	//    starts, exactly like the wasm host waits for 'init'
	const boot = 'createWasm().then(() => run());';
	if (!js.includes(boot)) fail('cannot find the boot call');
	js = js.replace(boot, `
self.__browsix_run = function (argv) {
	Module['arguments'] = argv || [];
	Module['noInitialRun'] = false;
	createWasm().then(() => run());
};`);

	const wrapped = harness.split('__HEAP_SIZE__').join(String(heapSize)) +
		'\n' + js + '\nself.__browsix_runtime_ready();\n';
	install('micropython-js', wrapped);
	console.log('  micropython-js (javascript, ' + wrapped.length + ' B)');
}

console.log('micropython: building from ' + path.relative(root, src));
if (wantWasm) buildWasm();
if (wantJs) buildJs();

// `python`, `mpy` and the friendly `micropython` name are *copies* of the
// binary, not wrappers: this dash cannot `exec` a wasm program, and a
// shell wrapper would be a second process in the foreground group, so ^C
// would kill the wrapper instead of reaching the interpreter.
const main = wantWasm ? 'micropython-w' : 'micropython-js';
const mainPath = path.join(binDir, main);
if (fs.existsSync(mainPath)) {
	const code = fs.readFileSync(mainPath);
	for (const alias of ['micropython', 'python', 'mpy']) {
		fs.writeFileSync(path.join(binDir, alias), code, { mode: 0o755 });
		installInIndex(alias);
	}
}

// build.mjs calls this before it packs the image itself
if (!process.argv.includes('--no-pack'))
	packFs(dist);
console.log('  installed: micropython-w, micropython-js, python, mpy');
