#!/usr/bin/env node
// uuencode — encode a file in uuencode format.
'use strict';
var fs = require('fs');

var argv = process.argv.slice(2);
if (argv.length < 1) {
	process.stderr.write('usage: uuencode [INFILE] REMOTENAME\n');
	process.exit(1);
}
var input = argv.length >= 2 ? argv[0] : '-';
var name = argv.length >= 2 ? argv[1] : argv[0];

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

function enc(bytes) {
	var out = 'begin 644 ' + name + '\n';
	for (var off = 0; off < bytes.length; off += 45) {
		var chunk = bytes.slice(off, off + 45);
		out += String.fromCharCode(32 + chunk.length);
		for (var i = 0; i < chunk.length; i += 3) {
			var b0 = chunk[i], b1 = chunk[i + 1] || 0, b2 = chunk[i + 2] || 0;
			out += String.fromCharCode(32 + ((b0 >> 2) & 63));
			out += String.fromCharCode(32 + (((b0 << 4) | (b1 >> 4)) & 63));
			out += String.fromCharCode(32 + (((b1 << 2) | (b2 >> 6)) & 63));
			out += String.fromCharCode(32 + (b2 & 63));
		}
		out += '\n';
	}
	out += '`\nend\n';
	return out;
}

var handle = function (text) {
	process.stdout.write(enc(bytesOf(String(text))), function () { process.exit(0); });
};
if (input === '-') {
	var chunks = [];
	process.stdin.on('data', function (c) { chunks.push(String(c)); });
	process.stdin.on('end', function () { handle(chunks.join('')); });
	process.stdin.resume();
} else {
	fs.readFile(input, 'utf8', function (err, text) {
		if (err) { process.stderr.write('uuencode: ' + input + ': ' + (err.code || 'No such file or directory') + '\n'); process.exit(1); }
		handle(text);
	});
}
