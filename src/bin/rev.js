#!/usr/bin/env node
// rev — reverse the characters of each line.
'use strict';
var fs = require('fs');

var files = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
if (!files.length) files = ['-'];

function emit(text) {
	var lines = String(text).split('\n');
	if (lines.length && lines[lines.length - 1] === '') lines.pop();
	lines.forEach(function (l) {
		process.stdout.write(l.split('').reverse().join('') + '\n');
	});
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
		if (err) { process.stderr.write('rev: ' + f + ': ' + (err.code || err.message) + '\n'); process.exitCode = 1; return next(); }
		emit(text);
		next();
	});
})();
