#!/usr/bin/env node
// tac — print files line by line, last line first.
'use strict';
var fs = require('fs');

var files = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
if (!files.length) files = ['-'];

function emit(text, sep) {
	var lines = text.split('\n');
	if (lines.length && lines[lines.length - 1] === '') lines.pop();
	for (var i = lines.length - 1; i >= 0; i--)
		process.stdout.write(lines[i] + '\n');
	process.stdout.write(sep);
}

var pending = files.slice();
(function next() {
	var f = pending.shift();
	if (!f) return process.exit(process.exitCode || 0);
	if (f === '-') {
		var chunks = [];
		process.stdin.on('data', function (c) { chunks.push(String(c)); });
		process.stdin.on('end', function () {
			emit(chunks.join(''), '');
			next();
		});
		process.stdin.resume();
		return;
	}
	fs.readFile(f, 'utf8', function (err, text) {
		if (err) {
			process.stderr.write('tac: ' + f + ': ' + (err.code || err.message) + '\n');
			process.exitCode = 1;
		} else {
			emit(String(text), '');
		}
		next();
	});
})();
