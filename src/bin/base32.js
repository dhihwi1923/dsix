#!/usr/bin/env node
// base32 — encode or decode base32 (-d), wrapping at 76 columns.
'use strict';
var fs = require('fs');

var decode = false, wrap = 76, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-d' || a === '--decode') decode = true;
	else if (a === '-w') wrap = parseInt(argv[++i], 10) || 0;
	else if (a.charAt(0) !== '-') files.push(a);
	else if (a !== '-') { process.stderr.write('base32: invalid option ' + a + '\n'); process.exit(1); }
}
if (!files.length) files = ['-'];

var ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function encode(bytes) {
	var out = '', bits = 0, value = 0;
	for (var i = 0; i < bytes.length; i++) {
		value = (value << 8) | bytes[i];
		bits += 8;
		while (bits >= 5) { out += ALPHA[(value >>> (bits - 5)) & 31]; bits -= 5; }
	}
	if (bits > 0) out += ALPHA[(value << (5 - bits)) & 31];
	while (out.length % 8) out += '=';
	return out;
}

function decodeText(text) {
	var clean = String(text).toUpperCase().replace(/[^A-Z2-7]/g, '');
	var bytes = [], bits = 0, value = 0;
	for (var i = 0; i < clean.length; i++) {
		var idx = ALPHA.indexOf(clean[i]);
		if (idx < 0) continue;
		value = (value << 5) | idx;
		bits += 5;
		if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
	}
	return bytes;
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

var queue = files.slice(), out = '';
(function next() {
	var f = queue.shift();
	if (!f) return process.stdout.write(out, function () { process.exit(0); });
	var handle = function (text) {
		if (decode) {
			var bytes = decodeText(text);
			for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
		} else {
			var enc = encode(bytesOf(text));
			if (wrap) {
				for (var j = 0; j < enc.length; j += wrap) out += enc.slice(j, j + wrap) + '\n';
			} else out += enc;
		}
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
		if (err) { process.stderr.write('base32: ' + f + ': ' + (err.code || 'No such file or directory') + '\n'); process.exitCode = 1; return next(); }
		handle(text);
	});
})();
