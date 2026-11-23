#!/usr/bin/env node
// fold — wrap each line to a given width.
//
//   fold [-w N] [-s] [FILE...]
'use strict';
var fs = require('fs');

var width = 80, spaces = false, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-w') width = parseInt(argv[++i], 10) || 80;
	else if (/^-w\d+$/.test(a)) width = parseInt(a.slice(2), 10);
	else if (a === '-s') spaces = true;
	else if (/^-\d+$/.test(a)) width = parseInt(a.slice(1), 10);
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: fold [-w N] [-s] [FILE...]\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('fold: unknown option ' + a + '\n'); process.exit(1); }
	else files.push(a);
}
if (!files.length) files = ['-'];

function wrap(line) {
	var out = [];
	while (line.length > width) {
		var cut = width;
		if (spaces) {
			var sp = line.lastIndexOf(' ', width);
			if (sp > 0) cut = sp + 1;
		}
		out.push(line.slice(0, cut));
		line = line.slice(cut);
	}
	out.push(line);
	return out.join('\n');
}

function emit(text) {
	var lines = String(text).split('\n');
	if (lines.length && lines[lines.length - 1] === '') lines.pop();
	lines.forEach(function (l) { process.stdout.write(wrap(l) + '\n'); });
}

var queue = files.slice();
(function next() {
	var f = queue.shift();
	if (!f) return process.exit(process.exitCode || 0);
	if (f === '-') {
		var chunks = [];
		process.stdin.on('data', function (c) { chunks.push(String(c)); });
		process.stdin.on('end', function () { emit(chunks.join('')); next(); });
		process.stdin.resume();
		return;
	}
	fs.readFile(f, 'utf8', function (err, text) {
		if (err) { process.stderr.write('fold: ' + f + ': ' + (err.code || err.message) + '\n'); process.exitCode = 1; return next(); }
		emit(text);
		next();
	});
})();
