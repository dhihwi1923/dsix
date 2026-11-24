#!/usr/bin/env node
// xxd — hex dump (or the reverse with -r).
//
//   xxd [-l LEN] [-c COLS] [-p] [FILE]
//   xxd -r [FILE]        hex dump back to binary
'use strict';
var fs = require('fs');

var reverse = false, plain = false, len = -1, cols = 16, file = null;
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-r') reverse = true;
	else if (a === '-p') plain = true;
	else if (a === '-l') len = parseInt(argv[++i], 10);
	else if (a === '-c') cols = parseInt(argv[++i], 10) || 16;
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: xxd [-r] [-p] [-l LEN] [-c COLS] [FILE]\n');
		process.exit(0);
	} else if (a.charAt(0) !== '-') file = a;
}

function hex2(n) { return ('0' + n.toString(16)).slice(-2); }

function bytesOf(text) {
	var b = [];
	for (var i = 0; i < text.length; i++) {
		var c = text.charCodeAt(i);
		if (c < 128) b.push(c);
		else if (c < 2048) b.push(192 | (c >> 6), 128 | (c & 63));
		else b.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63));
	}
	return b;
}

function dump(bytes) {
	if (len >= 0) bytes = bytes.slice(0, len);
	if (plain) {
		var s = '';
		for (var i = 0; i < bytes.length; i++) s += hex2(bytes[i]);
		process.stdout.write(s + '\n');
		return;
	}
	for (var off = 0; off < bytes.length; off += cols) {
		var chunk = bytes.slice(off, off + cols);
		var hex = chunk.map(hex2).join('');
		if (chunk.length < cols) hex += '   '.repeat(cols - chunk.length);
		var left = hex.slice(0, cols * 2).replace(/(.{8})/g, '$1 ').trim();
		var ascii = chunk.map(function (b) { return b >= 32 && b < 127 ? String.fromCharCode(b) : '.'; }).join('');
		process.stdout.write(('0000000' + off.toString(16)).slice(-8) + ': ' + left + '  ' + ascii + '\n');
	}
}

function undump(text) {
	var hex = String(text).replace(/^[0-9a-f]+:\s*/gm, '').replace(/[^0-9a-fA-F]/g, '');
	var n = Math.floor(hex.length / 2);
	// write a Buffer: a string would be UTF-8 encoded and 0xC8 would turn
	// into two bytes
	var out = new Uint8Array(n);
	for (var i = 0; i < n; i++)
		out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	process.stdout.write(toBuffer(out));
}

function toBuffer(u8) {
	if (typeof Buffer === 'undefined') return u8;
	try { if (Buffer.from) return Buffer.from(u8); } catch (e) { }
	var b = new Buffer(u8.length);
	for (var i = 0; i < u8.length; i++) b[i] = u8[i];
	return b;
}

function bytesOfData(data) {
	if (data && typeof data !== 'string' && typeof data.length === 'number')
		return Array.prototype.slice.call(data);   // binary read: keep the bytes
	return bytesOf(String(data));
}

// stdin chunks arrive as bytes (Array/Buffer); String() on those gives
// "72,101,108..." instead of "Hello"
function decodeText(chunk) {
	if (typeof chunk === 'string') return chunk;
	var u8 = (chunk && chunk.length !== undefined) ? chunk : [];
	var out = '', i = 0;
	while (i < u8.length) {
		var b = u8[i++];
		var cp;
		if (b < 0x80) cp = b;
		else if (b >= 0xf0) { cp = ((b & 7) << 18) | ((u8[i] & 63) << 12) | ((u8[i + 1] & 63) << 6) | (u8[i + 2] & 63); i += 3; }
		else if (b >= 0xe0) { cp = ((b & 15) << 12) | ((u8[i] & 63) << 6) | (u8[i + 1] & 63); i += 2; }
		else { cp = ((b & 31) << 6) | (u8[i] & 63); i += 1; }
		out += String.fromCodePoint(cp);
	}
	return out;
}

var handle = function (data) {
	if (reverse) undump(decodeText(data)); else dump(bytesOfData(data));
	process.exit(0);
};
if (!file || file === '-') {
	var chunks = [];
	process.stdin.on('data', function (c) { chunks.push(c); });
	process.stdin.on('end', function () {
		if (chunks.length && typeof chunks[0] !== 'string' && typeof chunks[0].length === 'number') {
			var all = [];
			for (var ci = 0; ci < chunks.length; ci++)
				all = all.concat(Array.prototype.slice.call(chunks[ci]));
			handle(all);
		} else {
			handle(chunks.join(''));
		}
	});
	process.stdin.resume();
} else {
	fs.readFile(file, function (err, text) {
		if (err) {
			process.stderr.write('xxd: ' + file + ': ' + (err.code || err.message) + '\n');
			process.exit(1);
		}
		handle(decodeText(text));
	});
}
