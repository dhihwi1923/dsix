#!/usr/bin/env node
// unexpand — convert leading spaces to tabs.
'use strict';
var fs = require('fs');

var tabs = 8, all = false, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-t') tabs = parseInt(argv[++i], 10) || 8;
	else if (a === '-a') all = true;
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: unexpand [-a] [-t N] [FILE...]\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('unexpand: unknown option ' + a + '\n'); process.exit(1); }
	else files.push(a);
}
if (!files.length) files = ['-'];

function convert(text) {
	return String(text).split('\n').map(function (line) {
		var col = 0, out = '', i = 0;
		while (i < line.length && (line[i] === ' ' || line[i] === '\t')) {
			if (line[i] === '\t') { out += '\t'; col += tabs - (col % tabs); i++; continue; }
			var spaces = 0;
			while (i < line.length && line[i] === ' ') { spaces++; i++; }
			for (var s = 0; s < spaces; s++) {
				if ((col + 1) % tabs === 0) out += '\t';
				else out += ' ';
				col++;
			}
		}
		if (!all) return out + line.slice(i);
		// -a: convert runs anywhere, using the column as the base
		out = '';
		col = 0;
		var pending = 0;
		for (var j = 0; j < line.length; j++) {
			var c = line[j];
			if (c === ' ') { pending++; col++; continue; }
			if (c === '\t') { pending = 0; out += '\t'; col += tabs - (col % tabs); continue; }
			while (pending > 0) { out += ' '; pending--; }
			out += c; col++;
		}
		while (pending-- > 0) out += ' ';
		return out;
	}).join('\n');
}

var queue = files.slice();
(function next() {
	var f = queue.shift();
	if (!f) return process.exit(process.exitCode || 0);
	if (f === '-') {
		var chunks = [];
		process.stdin.on('data', function (c) { chunks.push(String(c)); });
		process.stdin.on('end', function () { process.stdout.write(convert(chunks.join('')), function () { next(); }); });
		process.stdin.resume();
		return;
	}
	fs.readFile(f, 'utf8', function (err, text) {
		if (err) { process.stderr.write('unexpand: ' + f + ': ' + (err.code || 'No such file or directory') + '\n'); process.exitCode = 1; return next(); }
		process.stdout.write(convert(text), function () { next(); });
	});
})();
