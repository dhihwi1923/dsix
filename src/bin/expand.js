#!/usr/bin/env node
// expand — convert tabs to spaces.
//
//   expand [-t N] [FILE...]
'use strict';
var fs = require('fs');

var tabs = 8, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-t') tabs = parseInt(argv[++i], 10) || 8;
	else if (/^-t\d+$/.test(a)) tabs = parseInt(a.slice(2), 10);
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: expand [-t N] [FILE...]\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('expand: unknown option ' + a + '\n'); process.exit(1); }
	else files.push(a);
}
if (!files.length) files = ['-'];

function convert(text) {
	var out = '';
	String(text).split('\n').forEach(function (line, idx, all) {
		var col = 0;
		for (var i = 0; i < line.length; i++) {
			if (line[i] === '\t') {
				var n = tabs - (col % tabs);
				out += new Array(n + 1).join(' ');
				col += n;
			} else {
				out += line[i];
				col++;
			}
		}
		if (idx < all.length - 1) out += '\n';
	});
	return out;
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
		if (err) { process.stderr.write('expand: ' + f + ': ' + (err.code || 'No such file or directory') + '\n'); process.exitCode = 1; return next(); }
		process.stdout.write(convert(text), function () { next(); });
	});
})();
