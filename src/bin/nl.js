#!/usr/bin/env node
// nl — number the lines of files.
//
//   nl [-b a|t|n] [-w N] [-s SEP] [FILE...]
'use strict';
var fs = require('fs');

var body = 't', width = 6, sep = '\t', files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-b') body = argv[++i] || 't';
	else if (a === '-w') width = parseInt(argv[++i], 10) || 6;
	else if (a === '-s') sep = argv[++i] || '\t';
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: nl [-b a|t|n] [-w N] [-s SEP] [FILE...]\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('nl: unknown option ' + a + '\n'); process.exit(1); }
	else files.push(a);
}
if (!files.length) files = ['-'];

function convert(text) {
	var n = 1, out = '';
	String(text).split('\n').forEach(function (line, idx, all) {
		var numberIt = body === 'a' || (body === 't' && line.trim() !== '');
		if (numberIt) out += String(n++).padStart(width, ' ') + sep + line;
		else out += new Array(width + 1).join(' ') + sep + line;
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
		if (err) { process.stderr.write('nl: ' + f + ': ' + (err.code || 'No such file or directory') + '\n'); process.exitCode = 1; return next(); }
		process.stdout.write(convert(text), function () { next(); });
	});
})();
