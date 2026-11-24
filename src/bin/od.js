#!/usr/bin/env node
// od — dump files in octal/hex/character form.
//
//   od [-A d|o|x] [-t x1|o1|c|d1] [-N BYTES] [-v] [FILE...]
'use strict';
var fs = require('fs');

var addrFmt = 'o', type = 'o1', limit = -1, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-A') addrFmt = argv[++i];
	else if (a === '-t') type = argv[++i];
	else if (a === '-N') limit = parseInt(argv[++i], 10);
	else if (a === '-c') type = 'c';
	else if (a === '-b') type = 'o1';
	else if (a === '-d') type = 'd1';
	else if (a === '-x') type = 'x1';
	else if (a === '-o') type = 'o1';
	else if (a === '-v') { /* duplicates: we print all */ }
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: od [-A d|o|x] [-t x1|o1|c] [-N BYTES] [FILE...]\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') {
		process.stderr.write('od: unknown option ' + a + '\n');
		process.exit(1);
	} else files.push(a);
}
if (!files.length) files = ['-'];

function addr(n) {
	var s;
	if (addrFmt === 'd') s = String(n);
	else if (addrFmt === 'x') s = n.toString(16);
	else s = n.toString(8);
	return s.padStart(7, '0');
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

function dump(bytes) {
	var width = type === 'c' ? 16 : 16;
	for (var off = 0; off < bytes.length; off += width) {
		var chunk = bytes.slice(off, off + width);
		var cells = chunk.map(function (b) {
			if (type === 'c') {
				var ch = b >= 32 && b < 127 ? String.fromCharCode(b) : null;
				return ch ? ch.padStart(4, ' ') : (b === 10 ? '  \\n' : b === 9 ? '  \\t' : ' ' + ('0' + b.toString(8)).slice(-3));
			}
			if (type === 'x1') return b.toString(16).padStart(2, '0');
			if (type === 'd1') return String(b).padStart(4, ' ');
			return b.toString(8).padStart(3, '0');
		});
		process.stdout.write(addr(off) + ' ' + cells.join(' ') + '\n');
	}
	if (bytes.length) process.stdout.write(addr(bytes.length) + '\n');
}

var queue = files.slice();
(function next() {
	var f = queue.shift();
	if (!f) return process.exit(process.exitCode || 0);
	var handle = function (data) {
		var bytes;
		if (data && typeof data !== 'string' && typeof data.length === 'number') {
			// binary read: use the bytes as they are, not a UTF-8 round trip
			bytes = Array.prototype.slice.call(data);
		} else {
			bytes = bytesOf(String(data));
		}
		if (limit >= 0) bytes = bytes.slice(0, limit);
		dump(bytes);
		next();
	};
	if (f === '-') {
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
		return;
	}
	fs.readFile(f, function (err, data) {
		if (err) {
			process.stderr.write('od: ' + f + ': ' + (err.code || err.message) + '\n');
			process.exitCode = 1;
			return next();
		}
		handle(data);
	});
})();
