#!/usr/bin/env node
// rev — reverse the characters of each line.
'use strict';
var fs = require('fs');

var files = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
if (!files.length) files = ['-'];

function format(text) {
	var lines = String(text).split('\n');
	if (lines.length && lines[lines.length - 1] === '') lines.pop();
	// one write, not one per line: process.exit() is asynchronous, so a
	// series of writes can be cut short by the exit (the second line used
	// to vanish on anything longer than one line)
	var out2 = lines.map(function (l) { return l.split('').reverse().join(''); }).join('\n');
	if (out2) out2 += '\n';
	return out2;
}

var queue = files.slice();
(function next() {
	var f = queue.shift();
	if (!f) return process.exit(process.exitCode || 0);
	if (f === '-') {
		var chunks = [];
		process.stdin.on('data', function (c) { chunks.push(String(c)); });
		process.stdin.on('end', function () {
			var body = format(chunks.join(''));
			if (!body) return next();
			process.stdout.write(body, function () { next(); });
		});
		process.stdin.resume();
		return;
	}
	fs.readFile(f, 'utf8', function (err, text) {
		if (err) { process.stderr.write('rev: ' + f + ': ' + (err.code || err.message) + '\n'); process.exitCode = 1; return next(); }
		var body = format(text);
		if (!body) return next();
		process.stdout.write(body, function () { next(); });
	});
})();
