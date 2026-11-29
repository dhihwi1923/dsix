#!/usr/bin/env node
// Build the sysbench CPU test as a wasm program.
//
// The source is vendor/sysbench/sysbench.c: a standalone port of the cpu
// test from sysbench 1.0.20, with the benchmark loop copied verbatim so
// "events per second" is comparable with a native sysbench built from the
// same release.  It links nothing but libm.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileWasm, findWasiSdk } from './build-wasm.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const SYSBENCH_VERSION = '1.0.20';

export function buildSysbench(outDir, log = () => {}) {
	const cc = findWasiSdk();
	if (!cc) { log('no wasi-sdk found, skipping sysbench'); return 0; }
	const src = path.join(root, 'vendor/sysbench/sysbench.c');
	if (!fs.existsSync(src)) { log('vendor/sysbench/sysbench.c missing'); return 0; }
	fs.mkdirSync(outDir, { recursive: true });

	const { code, wasmSize } = compileWasm(cc, [src], path.join(root, 'vendor/sysbench'), {
		tag: 'sysbench',
		// sysbench is built with -O2 upstream; -Os would not be comparable
		// -ffp-contract=off so the wasm and the native reference build
		// of this file round the same way
		cflags: ['-O2', '-ffp-contract=off'],
		libs: ['-lm'],
	});
	fs.writeFileSync(path.join(outDir, 'sysbench'), code, { mode: 0o755 });
	log('sysbench (wasm, ' + wasmSize + ' B)');
	return 1;
}

if (process.argv[1] && process.argv[1].endsWith('build-sysbench.mjs')) {
	const out = process.argv[2] || path.join(root, 'dist/fs/usr/bin');
	const n = buildSysbench(out, (m) => console.log('  ' + m));
	if (!n) process.exit(1);
}
