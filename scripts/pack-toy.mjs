#!/usr/bin/env node
// Assemble the upload artifact for the platform: dist-toy/ + toy.zip.
//
// Rules the platform enforces:
//   * index.html at the ZIP root (not inside a folder)
//   * index.html <= 1 MB after unpacking
//   * only whitelisted extensions -- no extensionless files, no .txt
//   * relative paths only (the page runs under /toy/<slug>/)
//   * total <= 50 MB
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipDirectory } from './pack-fs.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const out = path.join(root, 'dist-toy');

if (!fs.existsSync(path.join(dist, 'fs.data'))) {
	console.error('pack-toy: build first (npm run build)');
	process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

function copy(from, to) {
	fs.cpSync(path.join(dist, from), path.join(out, to), { recursive: true });
}

copy('index.html', 'index.html');
copy('terminal.js', 'terminal.js');
if (fs.existsSync(path.join(dist, 'vendor'))) copy('vendor', 'vendor');
copy('fs/boot/kernel.js', 'fs/boot/kernel.js');
copy('fs.data', 'fs.data');

// keep the upload lean and inside the whitelist
const ALLOW = new Set(['.html', '.htm', '.css', '.js', '.json', '.wasm', '.data',
	'.md', '.csv', '.tsv', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp',
	'.ico', '.woff2', '.woff', '.ttf', '.eot', '.mp3', '.wav', '.ogg', '.m4a',
	'.mp4', '.webm']);
const bad = [];
let total = 0;
(function walk(dir) {
	for (const name of fs.readdirSync(dir)) {
		const full = path.join(dir, name);
		const st = fs.statSync(full);
		if (st.isDirectory()) { walk(full); continue; }
		const ext = path.extname(name).toLowerCase();
		if (!ALLOW.has(ext)) bad.push(path.relative(out, full));
		total += st.size;
	}
})(out);

const indexSize = fs.statSync(path.join(out, 'index.html')).size;
if (bad.length) {
	console.error('pack-toy: files the platform will reject:');
	for (const f of bad) console.error('  ' + f);
	process.exit(1);
}
if (indexSize > 1024 * 1024) {
	console.error('pack-toy: index.html is ' + indexSize + ' bytes (limit 1 MB)');
	process.exit(1);
}

// zip it (stored; the platform unzips it anyway)
const zip = path.join(root, 'toy.zip');
fs.writeFileSync(zip, zipDirectory(out));
const zipSize = fs.statSync(zip).size;

console.log('  dist-toy/: ' + (total / 1024 / 1024).toFixed(1) + ' MB' +
	'  index.html: ' + (indexSize / 1024).toFixed(0) + ' KB');
console.log('  toy.zip:   ' + (zipSize / 1024 / 1024).toFixed(1) + ' MB');
