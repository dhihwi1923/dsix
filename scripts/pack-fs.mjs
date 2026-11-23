#!/usr/bin/env node
// Pack dist/fs into a single stored (uncompressed) ZIP: dist/fs.data.
//
// Why: the platform only accepts whitelisted extensions, and the image is
// full of extensionless files (/etc/passwd, /usr/bin/ls).  Zipping them
// keeps the tree intact and gives it a .data extension, which is allowed.
// It also turns ~150 XHRs into one request.
import fs from 'node:fs';
import path from 'node:path';

const CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();

function crc32(buf) {
	let crc = 0xffffffff;
	for (let i = 0; i < buf.length; i++)
		crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
	return (crc ^ 0xffffffff) >>> 0;
}

function walk(dir, prefix, out) {
	for (const name of fs.readdirSync(dir).sort()) {
		const full = path.join(dir, name);
		const rel = prefix ? prefix + '/' + name : name;
		const st = fs.statSync(full);
		if (st.isDirectory()) {
			out.push({ name: rel + '/', dir: true, mtime: st.mtime });
			walk(full, rel, out);
		} else if (st.isFile()) {
			out.push({ name: rel, data: fs.readFileSync(full), mtime: st.mtime });
		}
	}
}

function dosTime(d) {
	const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() / 2) & 31);
	const date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
	return { time, date };
}

export function zipDirectory(dir) {
	const entries = [];
	walk(dir, '', entries);
	const locals = [];
	const central = [];
	let offset = 0;
	for (const e of entries) {
		const nameBuf = Buffer.from(e.name, 'utf8');
		const data = e.dir ? Buffer.alloc(0) : e.data;
		const crc = e.dir ? 0 : crc32(data);
		const { time, date } = dosTime(e.mtime || new Date());
		const local = Buffer.alloc(30 + nameBuf.length);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0, 6);
		local.writeUInt16LE(0, 8);
		local.writeUInt16LE(time, 10);
		local.writeUInt16LE(date, 12);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(nameBuf.length, 26);
		local.writeUInt16LE(0, 28);
		nameBuf.copy(local, 30);
		locals.push(local, data);

		const cen = Buffer.alloc(46 + nameBuf.length);
		cen.writeUInt32LE(0x02014b50, 0);
		cen.writeUInt16LE(20, 4);
		cen.writeUInt16LE(20, 6);
		cen.writeUInt16LE(0, 8);
		cen.writeUInt16LE(0, 10);
		cen.writeUInt16LE(time, 12);
		cen.writeUInt16LE(date, 14);
		cen.writeUInt32LE(crc, 16);
		cen.writeUInt32LE(data.length, 20);
		cen.writeUInt32LE(data.length, 24);
		cen.writeUInt16LE(nameBuf.length, 28);
		cen.writeUInt16LE(0, 30);
		cen.writeUInt16LE(0, 32);
		cen.writeUInt16LE(0, 34);
		cen.writeUInt16LE(0, 36);
		cen.writeUInt32LE(0, 38);
		cen.writeUInt32LE(offset, 42);
		nameBuf.copy(cen, 46);
		central.push(cen);
		offset += local.length + data.length;
	}
	const centralBuf = Buffer.concat(central);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(0, 4);
	eocd.writeUInt16LE(0, 6);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(centralBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	eocd.writeUInt16LE(0, 20);
	return Buffer.concat([...locals, centralBuf, eocd]);
}

export function packFs(distDir) {
	const fsRoot = path.join(distDir, 'fs');
	if (!fs.existsSync(fsRoot)) return null;
	const entries = [];
	walk(fsRoot, '', entries);

	const locals = [];
	const central = [];
	let offset = 0;
	for (const e of entries) {
		const nameBuf = Buffer.from(e.name, 'utf8');
		const data = e.dir ? Buffer.alloc(0) : e.data;
		const crc = e.dir ? 0 : crc32(data);
		const { time, date } = dosTime(e.mtime || new Date());

		const local = Buffer.alloc(30 + nameBuf.length);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);          // version needed
		local.writeUInt16LE(0, 6);           // flags
		local.writeUInt16LE(0, 8);           // stored
		local.writeUInt16LE(time, 10);
		local.writeUInt16LE(date, 12);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(nameBuf.length, 26);
		local.writeUInt16LE(0, 28);
		nameBuf.copy(local, 30);

		locals.push(local, data);

		const cen = Buffer.alloc(46 + nameBuf.length);
		cen.writeUInt32LE(0x02014b50, 0);
		cen.writeUInt16LE(20, 4);
		cen.writeUInt16LE(20, 6);
		cen.writeUInt16LE(0, 8);
		cen.writeUInt16LE(0, 10);
		cen.writeUInt16LE(time, 12);
		cen.writeUInt16LE(date, 14);
		cen.writeUInt32LE(crc, 16);
		cen.writeUInt32LE(data.length, 20);
		cen.writeUInt32LE(data.length, 24);
		cen.writeUInt16LE(nameBuf.length, 28);
		cen.writeUInt16LE(0, 30);
		cen.writeUInt16LE(0, 32);
		cen.writeUInt16LE(0, 34);
		cen.writeUInt16LE(0, 36);
		cen.writeUInt32LE(0, 38);
		cen.writeUInt32LE(offset, 42);
		nameBuf.copy(cen, 46);
		central.push(cen);

		offset += local.length + data.length;
	}

	const centralBuf = Buffer.concat(central);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(0, 4);
	eocd.writeUInt16LE(0, 6);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(centralBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	eocd.writeUInt16LE(0, 20);

	const outPath = path.join(distDir, 'fs.data');
	fs.writeFileSync(outPath, Buffer.concat([...locals, centralBuf, eocd]));
	return { path: outPath, size: fs.statSync(outPath).size, entries: entries.length };
}

if (process.argv[1] && process.argv[1].endsWith('pack-fs.mjs')) {
	const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
	const r = packFs(path.join(root, 'dist'));
	if (!r) {
		console.error('pack-fs: dist/fs not found');
		process.exit(1);
	}
	console.log('  fs.data: ' + r.entries + ' entries, ' + (r.size / 1024 / 1024).toFixed(1) + ' MB');
}
