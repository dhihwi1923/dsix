#!/usr/bin/env node
// hexdump — dump files in hex/octal/char.
//
//   hexdump [-C] [-b] [-c] [-d] [-o] [-x] [-n LEN] [-s OFFSET] [FILE]
'use strict';
var fs = require('fs');

var mode = 'x2', limit = -1, skip = 0, file = null;
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-C') mode = 'C';
	else if (a === '-b') mode = 'o1';
	else if (a === '-c') mode = 'c';
	else if (a === '-d') mode = 'd2';
	else if (a === '-o') mode = 'o2';
	else if (a === '-x') mode = 'x2';
	else if (a === '-n') limit = parseInt(argv[++i], 10);
	else if (a === '-s') skip = parseInt(argv[++i], 10);
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: hexdump [-C] [-b] [-c] [-d] [-o] [-x] [-n LEN] [FILE]\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('hexdump: unknown option ' + a + '\n'); process.exit(1); }
	else file = a;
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

function hx(n) { return ('0' + n.toString(16)).slice(-2); }

function dump(bytes) {
	if (skip) bytes = bytes.slice(skip);
	if (limit >= 0) bytes = bytes.slice(0, limit);
	for (var off = 0; off < bytes.length; off += 16) {
		var chunk = bytes.slice(off, off + 16);
		var line;
		if (mode === 'C') {
			var hex = chunk.map(hx).join(' ').slice(0, 23).padEnd(23, ' ');
			var hex2 = chunk.map(hx).join(' ').padEnd(47, ' ');
			var ascii = chunk.map(function (b) { return b >= 32 && b < 127 ? String.fromCharCode(b) : '.'; }).join('');
			line = (off + skip).toString(16).padStart(8, '0') + '  ' + hex2 + '  |' + ascii + '|';
		} else {
			var width = mode === 'c' ? 16 : mode === 'o1' ? 16 : 8;
			var cells = chunk.map(function (b) {
				if (mode === 'c') return b >= 32 && b < 127 ? '  ' + String.fromCharCode(b) : ' ' + ('00' + b.toString(8)).slice(-3);
				if (mode === 'o1') return ('00' + b.toString(8)).slice(-3);
				if (mode === 'd2') return String(b).padStart(5, ' ');
				if (mode === 'o2') return b.toString(8).padStart(6, ' ');
				return hx(b);
			});
			line = (off + skip).toString(16).padStart(7, '0') + ' ' + cells.join(' ');
		}
		process.stdout.write(line.replace(/\s+$/, '') + '\n');
	}
}

var handle = function (text) {
	dump(bytesOf(String(text)));
	process.exit(0);
};
if (!file || file === '-') {
	var chunks = [];
	process.stdin.on('data', function (c) { chunks.push(String(c)); });
	process.stdin.on('end', function () { handle(chunks.join('')); });
	process.stdin.resume();
} else {
	fs.readFile(file, 'utf8', function (err, text) {
		if (err) { process.stderr.write('hexdump: ' + file + ': ' + (err.code || 'No such file or directory') + '\n'); process.exit(1); }
		handle(text);
	});
}
