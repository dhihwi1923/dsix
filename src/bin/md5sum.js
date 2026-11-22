#!/usr/bin/env node
// md5sum — checksum files (or stdin) like the real thing.
'use strict';

var fs = require('fs');

var S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
         5, 9,14,20,5, 9,14,20,5, 9,14,20,5, 9,14,20,
         4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
         6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
var K = [];
for (var i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);

function md5(bytes) {
	var len = bytes.length;
	var withPad = new Uint8Array((((len + 8) >> 6) + 1) << 6);
	withPad.set(bytes);
	withPad[len] = 0x80;
	var bitLen = len * 8;
	withPad[withPad.length - 8] = bitLen & 0xff;
	withPad[withPad.length - 7] = (bitLen >>> 8) & 0xff;
	withPad[withPad.length - 6] = (bitLen >>> 16) & 0xff;
	withPad[withPad.length - 5] = (bitLen >>> 24) & 0xff;

	var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
	var M = new Array(16);

	for (var off = 0; off < withPad.length; off += 64) {
		for (var j = 0; j < 16; j++) {
			M[j] = withPad[off + j * 4] | (withPad[off + j * 4 + 1] << 8) |
			       (withPad[off + j * 4 + 2] << 16) | (withPad[off + j * 4 + 3] << 24);
		}
		var A = a0, B = b0, C = c0, D = d0;
		for (var k = 0; k < 64; k++) {
			var F, g;
			if (k < 16) { F = (B & C) | (~B & D); g = k; }
			else if (k < 32) { F = (D & B) | (~D & C); g = (5 * k + 1) & 15; }
			else if (k < 48) { F = B ^ C ^ D; g = (3 * k + 5) & 15; }
			else { F = C ^ (B | ~D); g = (7 * k) & 15; }
			F = (F + A + K[k] + M[g]) | 0;
			A = D; D = C; C = B;
			B = (B + ((F << S[k]) | (F >>> (32 - S[k])))) | 0;
		}
		a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
	}
	return [a0, b0, c0, d0].map(function (n) {
		var s = '';
		for (var k = 0; k < 4; k++) {
			var b = (n >>> (k * 8)) & 0xff;
			s += (b < 16 ? '0' : '') + b.toString(16);
		}
		return s;
	}).join('');
}

function toBytes(str) {
	var out = new Uint8Array(str.length);
	for (var i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
	return out;
}

var files = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });

function sumText(name, text) {
	process.stdout.write(md5(toBytes(text)) + (name ? '  ' + name : '') + '\n');
}

if (!files.length) {
	var buf = '';
	process.stdin.on('data', function (c) { buf += String(c); });
	process.stdin.on('end', function () { sumText(null, buf); process.exit(0); });
} else {
	var left = files.length, code = 0;
	files.forEach(function (f) {
		fs.readFile(f, 'utf-8', function (err, text) {
			if (err) {
				process.stderr.write('md5sum: ' + f + ': No such file or directory\n');
				code = 1;
			} else {
				sumText(f, text);
			}
			if (--left === 0) process.exit(code);
		});
	});
}
