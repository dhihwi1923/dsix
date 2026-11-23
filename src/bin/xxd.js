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
	var out = [];
	for (var i = 0; i + 1 < hex.length; i += 2)
		out.push(String.fromCharCode(parseInt(hex.slice(i, i + 2), 16)));
	process.stdout.write(out.join(''));
}

var handle = function (text) {
	if (reverse) undump(text); else dump(bytesOf(String(text)));
	process.exit(0);
};
if (!file || file === '-') {
	var chunks = [];
	process.stdin.on('data', function (c) { chunks.push(String(c)); });
	process.stdin.on('end', function () { handle(chunks.join('')); });
	process.stdin.resume();
} else {
	fs.readFile(file, 'utf8', function (err, text) {
		if (err) {
			process.stderr.write('xxd: ' + file + ': ' + (err.code || err.message) + '\n');
			process.exit(1);
		}
		handle(text);
	});
}
