#!/usr/bin/env node
// Compile one C file into a runnable system command, without touching the
// build tree by hand.
//
//   npm run cc -- hello.c
//   npm run cc -- hello.c -o greet
//
// The result lands in dist/fs/usr/bin and is added to index.json, so a
// running `npm run serve` picks it up on the next page load (the browser
// fetches the file by name; no rebuild of the image is needed).
//
// The compiler is the current dist's host layer: src/runtime/wasm-host.js
// plus the wasm bytes inlined as base64, exactly like scripts/build-wasm.mjs.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { knownImports } from './build-wasm.mjs';
import { packFs } from './pack-fs.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

function fail(msg) {
	console.error('cc: ' + msg);
	process.exit(1);
}

function findClang() {
	if (process.env.WASI_SDK)
		return path.join(process.env.WASI_SDK, 'bin/clang');
	const base = path.join(root, '../toolchain');
	if (fs.existsSync(base)) {
		for (const d of fs.readdirSync(base)) {
			if (!d.startsWith('wasi-sdk')) continue;
			const c = path.join(base, d, 'bin/clang');
			if (fs.existsSync(c)) return c;
		}
	}
	return null;
}

// arguments
const argv = process.argv.slice(2);
let src = null;
let outName = null;
let useExceptions = false;
for (let i = 0; i < argv.length; i++) {
	const a = argv[i];
	if (a === '--exceptions') useExceptions = true;
	else if (a === '-o') outName = argv[++i];
	else if (a === '-h' || a === '--help') {
		console.log('usage: npm run cc -- FILE.c [-o NAME] [--exceptions]');
		process.exit(0);
	} else if (a.charAt(0) === '-') fail('unknown option ' + a);
	else src = a;
}
if (!src) fail('no source file (try: npm run cc -- hello.c)');
src = path.resolve(src);
if (!fs.existsSync(src)) fail('no such file: ' + src);

let clang = findClang();
if (!clang) fail('no wasi-sdk found (set WASI_SDK=/path/to/wasi-sdk)');
const isCxx = /\.(cc|cpp|cxx|C)$/.test(src);
if (isCxx)
	clang = clang.replace(/clang$/, 'clang++');

const binDir = path.join(dist, 'fs/usr/bin');
if (!fs.existsSync(binDir))
	fail('dist/ is not built yet — run `npm run build` first');

const name = outName || path.basename(src, '.c');
const tmp = path.join(root, 'dist/.cc.wasm');
// Exceptions are opt-in: the default is -fno-exceptions (small); with
// --exceptions the sysroot's wasm-EH libc++/libunwind get linked.
const sysroot = path.join(path.dirname(path.dirname(clang)), 'share/wasi-sysroot');
const ehDir = path.join(sysroot, 'lib/wasm32-wasip1/eh');
const extra = (process.env.BROWSIX_CXX_EXTRA || '').trim();
const cxxFlags = isCxx
	? (useExceptions
		? ['-fwasm-exceptions', '-mllvm', '-wasm-use-legacy-eh=true',
		   '-L' + ehDir, '-lc++', '-lc++abi', '-lunwind']
		: ['-fno-exceptions'])
	: [];
if (extra) cxxFlags.push(...extra.split(/\s+/));
execFileSync(clang, [
	src, '-Os', ...cxxFlags, '-o', tmp, '-Wl,--strip-all',
	'--sysroot=' + sysroot,
], { stdio: ['ignore', 'inherit', 'pipe'] });

const bin = fs.readFileSync(tmp);
fs.rmSync(tmp);

const mod = new WebAssembly.Module(bin);
const missing = WebAssembly.Module.imports(mod)
	.map((i) => i.name)
	.filter((n) => !knownImports.has(n));
if (missing.length)
	fail('this program needs WASI calls the host does not implement:\n' +
		'  ' + missing.join(', ') + '\n' +
		'  (directory listing via opendir/readdir is the usual culprit)');
const exports = WebAssembly.Module.exports(mod).map((e) => e.name);
if (!exports.includes('memory') || !exports.includes('_start'))
	fail('compiled module does not export memory+_start');

const host = fs.readFileSync(path.join(root, 'src/runtime/wasm-host.js'), 'utf8')
	.split('__WASM_B64__').join(JSON.stringify(bin.toString('base64')));

let installAs = name;
const target = path.join(binDir, installAs);
if (fs.existsSync(target) && !outName)
	installAs = name + '-w';           // never clobber an existing tool
fs.writeFileSync(path.join(binDir, installAs), host, { mode: 0o755 });

// make BrowserFS see it
const idxPath = path.join(dist, 'fs/index.json');
const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
idx.usr = idx.usr || {};
idx.usr.bin = idx.usr.bin || {};
idx.usr.bin[installAs] = null;
fs.writeFileSync(idxPath, JSON.stringify(idx));

console.log(`cc: ${path.basename(src)} -> /usr/bin/${installAs}  (${bin.length} bytes of wasm)`);
packFs(dist);
console.log('    reload the page, then run: ' + installAs);
