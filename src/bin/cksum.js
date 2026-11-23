#!/usr/bin/env node
// cksum — POSIX CRC32 checksum and byte count.
'use strict';
var fs = require('fs');

// POSIX cksum uses CRC-32/CKSUM (polynomial 0x04C11DB7, MSB first) with
// the file length appended -- not the zlib CRC-32 everyone reaches for.
var TABLE = [];
for (var n = 0; n < 256; n++) {
	var c = n << 24;
	for (var k = 0; k < 8; k++)
		c = (c & 0x80000000) ? ((c << 1) ^ 0x04c11db7) : (c << 1);
	TABLE[n] = c >>> 0;
}

function crc32(bytes) {
	var crc = 0;
	for (var i = 0; i < bytes.length; i++)
		crc = ((crc << 8) ^ TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
	var len = bytes.length;
	while (len) {
		crc = ((crc << 8) ^ TABLE[((crc >>> 24) ^ (len & 0xff)) & 0xff]) >>> 0;
		len = Math.floor(len / 256);
	}
	return (~crc) >>> 0;
}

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

var files = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
if (!files.length) files = ['-'];

var queue = files.slice(), out = '', status = 0;
(function next() {
	var f = queue.shift();
	if (!f) return process.stdout.write(out, function () { process.exit(status); });
	var handle = function (text) {
		var bytes = bytesOf(String(text));
		out += crc32(bytes) + ' ' + bytes.length + ' ' + (f === '-' ? '-' : f) + '\n';
		next();
	};
	if (f === '-') {
		var chunks = [];
		process.stdin.on('data', function (c) { chunks.push(String(c)); });
		process.stdin.on('end', function () { handle(chunks.join('')); });
		process.stdin.resume();
		return;
	}
	fs.readFile(f, 'utf8', function (err, text) {
		if (err) { process.stderr.write('cksum: ' + f + ': ' + (err.code || 'No such file or directory') + '\n'); status = 1; return next(); }
		handle(text);
	});
})();
