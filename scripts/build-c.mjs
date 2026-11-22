#!/usr/bin/env node
// Compile C programs into the system.
//
// Each program in src/c/*.c is built with Emscripten into a single
// JavaScript file (wasm2js output, pure WASI imports, no Emscripten
// runtime) and gets our host layer (src/runtime/browsix-wasi.js) glued in
// front of it.  The result is a normal Browsix executable: the kernel sees
// JavaScript, starts it in a worker, sends it argv/env, and the program
// makes blocking syscalls through a SharedArrayBuffer.
//
// Emscripten is optional: without it the build simply skips this step, so
// a fresh checkout still builds.

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cSrc = path.join(root, 'src/c');
const harnessPath = path.join(root, 'src/runtime/browsix-wasi.js');

export function findEmcc() {
	if (process.env.EMCC) return process.env.EMCC;
	const candidates = [
		path.join(root, '../toolchain/emsdk/upstream/emscripten/emcc'),
		path.join(process.env.HOME || '', 'emsdk/upstream/emscripten/emcc'),
	];
	for (const c of candidates)
		if (fs.existsSync(c)) return c;
	const which = spawnSync('which', ['emcc'], { encoding: 'utf8' });
	if (which.status === 0) return which.stdout.trim();
	return null;
}

const harness = fs.readFileSync(harnessPath, 'utf8');
// names the host layer implements, so a program that needs more fails loudly
const implemented = new Set(
	[...harness.matchAll(/^\s*wasi\.([A-Za-z0-9_]+) = /gm)].map((m) => m[1]));

export function compileC(emcc, src, outDir) {
	const base = path.basename(src, '.c');
	const tmp = path.join(outDir, '.' + base + '.emcc.js');
	const args = [
		src, '-O1',
		'-sWASM=0',                 // emit JavaScript (wasm2js), not wasm
		'-sINVOKE_RUN=0',           // we call main ourselves, after 'init'
		'-sALLOW_MEMORY_GROWTH=0',  // the heap must stay a SAB
		'-sENVIRONMENT=worker',
		'-sINITIAL_MEMORY=16777216',
		'-sEXPORTED_FUNCTIONS=_main,_fflush',
		'-o', tmp,
	];
	execFileSync(emcc, args, { stdio: ['ignore', 'ignore', 'pipe'] });

	let js = fs.readFileSync(tmp, 'utf8');
	fs.rmSync(tmp);

	// 1. the module's memory becomes the shared heap the kernel can touch
	const mem = js.match(/var buffer = new ArrayBuffer\((\d+)\);/);
	if (!mem) throw new Error(base + ': cannot find the module memory allocation');
	const heapSize = +mem[1];
	js = js.replace(mem[0], 'var buffer = self.__browsixHeap;');

	// 2. imports we implement come from the host layer; everything else
	//    (memcpy, math, Emscripten helpers) keeps its Emscripten definition
	const imports = js.match(/var wasmImports = \{[\s\S]*?\n\};/);
	if (!imports) throw new Error(base + ': cannot find the wasmImports table');
	let table = imports[0];
	const names = [...table.matchAll(/^\s*([A-Za-z0-9_$]+):/gm)].map((m) => m[1]);
	for (const n of names) {
		if (!implemented.has(n)) continue;
		const re = new RegExp('^(\\s*' + n.replace(/\$/g, '\\$') + ':)\\s*[A-Za-z0-9_$.]+', 'm');
		if (!re.test(table)) throw new Error(base + ': cannot patch import ' + n);
		table = table.replace(re, '$1 self.__browsix_wasi.' + n);
	}
	js = js.replace(imports[0], table);

	const host = harness.split('__HEAP_SIZE__').join(String(heapSize));
	return { name: base, code: host + '\n' + js };
}

export function buildCPrograms(outDir, log = () => {}) {
	const emcc = findEmcc();
	if (!emcc) {
		log('no emscripten found, skipping C programs');
		return 0;
	}
	if (!fs.existsSync(cSrc)) return 0;
	let n = 0;
	for (const f of fs.readdirSync(cSrc).sort()) {
		if (!f.endsWith('.c')) continue;
		const { name, code } = compileC(emcc, path.join(cSrc, f), root);
		// a C program never silently replaces a hand-written tool: the
		// JavaScript ones (cat, ls, ...) are more complete.  A name
		// clash gets a "-c" suffix instead.
		let installAs = name;
		if (fs.existsSync(path.join(outDir, name)))
			installAs = name + '-c';
		fs.writeFileSync(path.join(outDir, installAs), code, { mode: 0o755 });
		log(installAs + ' (C)');
		n++;
	}
	return n;
}

if (process.argv[1] && process.argv[1].endsWith('build-c.mjs')) {
	const out = process.argv[2];
	if (!out) {
		console.error('usage: build-c.mjs <output-dir>');
		process.exit(2);
	}
	const n = buildCPrograms(out, (m) => console.log('  ' + m));
	console.log(`  ${n} C program(s)`);
}
