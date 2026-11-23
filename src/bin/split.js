#!/usr/bin/env node
// split — split a file into pieces.
//
//   split [-l LINES] [-b BYTES] [-d] [-a N] [--additional-suffix=S] [IN [PREFIX]]
'use strict';
var fs = require('fs');

var lines = 1000, bytes = 0, numeric = false, suffixLen = 2, extra = '';
var args = process.argv.slice(2), files = [];
for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (a === '-l') lines = parseInt(args[++i], 10) || 1000;
	else if (a === '-b') bytes = parseInt(args[++i], 10) || 0;
	else if (a === '-d') numeric = true;
	else if (a === '-a') suffixLen = parseInt(args[++i], 10) || 2;
	else if (a.indexOf('--additional-suffix=') === 0) extra = a.slice('--additional-suffix='.length);
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: split [-l LINES] [-b BYTES] [-d] [-a N] [IN [PREFIX]]\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('split: unknown option ' + a + '\n'); process.exit(1); }
	else files.push(a);
}
if (!files.length) files = ['-'];
var prefix = files[1] || 'x';
var input = files[0] === '-' ? null : files[0];

function suffix(n) {
	var s = numeric ? String(n) : '';
	if (!numeric) {
		s = '';
		for (var i = 0; i < suffixLen; i++) {
			s = String.fromCharCode(97 + (n % 26)) + s;
			n = Math.floor(n / 26);
		}
	} else {
		s = String(n).padStart(suffixLen, '0');
	}
	return s;
}

function writePieces(text) {
	var chunks = [];
	if (bytes) {
		for (var off = 0; off < text.length; off += bytes)
			chunks.push(text.slice(off, off + bytes));
	} else {
		var all = text.split('\n');
		if (all.length && all[all.length - 1] === '') all.pop();
		for (var i = 0; i < all.length; i += lines)
			chunks.push(all.slice(i, i + lines).join('\n') + (i + lines < all.length ? '\n' : '\n'));
	}
	if (!chunks.length) chunks = [''];
	var idx = 0;
	(function next() {
		if (idx >= chunks.length) return process.exit(0);
		var name = prefix + suffix(idx) + extra;
		idx++;
		fs.writeFile(name, chunks[idx - 1], function (err) {
			if (err) { process.stderr.write('split: ' + name + ': ' + (err.code || err.message) + '\n'); process.exit(1); }
			next();
		});
	})();
}

if (!input) {
	var chunks = [];
	process.stdin.on('data', function (c) { chunks.push(String(c)); });
	process.stdin.on('end', function () { writePieces(chunks.join('')); });
	process.stdin.resume();
} else {
	fs.readFile(input, 'utf8', function (err, text) {
		if (err) { process.stderr.write('split: ' + input + ': ' + (err.code || err.message) + '\n'); process.exit(1); }
		writePieces(String(text));
	});
}
