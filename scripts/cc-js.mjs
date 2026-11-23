#!/usr/bin/env node
// Compile one C file to JavaScript (Emscripten wasm2js) and install it as
// a system command — the counterpart of scripts/cc-wasm.mjs.
//
//   npm run cc-js -- hello.c
//   npm run cc-js -- hello.c -o greet
//
// Why both exist: the wasm build is smaller and starts a little faster,
// but emscripten's standalone wasm has no libc filesystem.  The JS build
// goes through Emscripten's syscall layer (which this project patches to
// call the kernel), so it keeps fopen()/fread() working.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileC, findEmcc } from './build-c.mjs';
import { packFs } from './pack-fs.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

function fail(msg) { console.error('cc-js: ' + msg); process.exit(1); }

const argv = process.argv.slice(2);
let src = null, outName = null;
for (let i = 0; i < argv.length; i++) {
	const a = argv[i];
	if (a === '-o') outName = argv[++i];
	else if (a === '-h' || a === '--help') { console.log('usage: npm run cc-js -- FILE.c [-o NAME]'); process.exit(0); }
	else if (a.charAt(0) === '-') fail('unknown option ' + a);
	else src = a;
}
if (!src) fail('no source file (try: npm run cc-js -- hello.c)');
src = path.resolve(src);
if (!fs.existsSync(src)) fail('no such file: ' + src);

const emcc = findEmcc();
if (!emcc) fail('no emscripten found (set EMCC=/path/to/emcc, or install emsdk)');

const binDir = path.join(dist, 'fs/usr/bin');
if (!fs.existsSync(binDir)) fail('dist/ is not built yet — run `npm run build` first');

const { name, code } = compileC(emcc, src, root);
const wanted = outName || name;
let installAs = wanted;
const target = path.join(binDir, installAs);
if (fs.existsSync(target) && !outName) installAs = wanted + '-js';
fs.writeFileSync(path.join(binDir, installAs), code, { mode: 0o755 });

const idxPath = path.join(dist, 'fs/index.json');
const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
idx.usr = idx.usr || {};
idx.usr.bin = idx.usr.bin || {};
idx.usr.bin[installAs] = null;
fs.writeFileSync(idxPath, JSON.stringify(idx));

console.log(`cc-js: ${path.basename(src)} -> /usr/bin/${installAs}  (${code.length} bytes of JavaScript)`);
packFs(dist);
console.log('       reload the page, then run: ' + installAs);
