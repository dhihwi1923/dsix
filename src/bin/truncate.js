#!/usr/bin/env node
// truncate — shrink or extend a file to a given size.
//
//   truncate -s SIZE FILE...        SIZE: N, +N, -N, with optional k/m/g
//
// browser-node has no ftruncate(2) binding, so the file is read and
// written back; that is exact for text files.
'use strict';
var fs = require('fs');

var sizeSpec = null, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-s') sizeSpec = argv[++i];
	else if (a === '-c') { /* ignore */ }
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: truncate -s SIZE FILE...\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('truncate: unknown option ' + a + '\n'); process.exit(1); }
	else files.push(a);
}
if (sizeSpec === null || !files.length) {
	process.stderr.write('usage: truncate -s SIZE FILE...\n');
	process.exit(1);
}
var m = /^([+-]?)(\d+)([kmg]?)$/i.exec(sizeSpec);
if (!m) { process.stderr.write('truncate: invalid size: ' + sizeSpec + '\n'); process.exit(1); }
var sign = m[1], base = parseInt(m[2], 10) * ({ k: 1024, m: 1048576, g: 1073741824 }[m[3].toLowerCase()] || 1);

var status = 0;
var queue = files.slice();
(function next() {
	var f = queue.shift();
	if (!f) return process.exit(status);
	fs.readFile(f, 'utf8', function (err, text) {
		var current = err ? 0 : String(text).length;
		if (err && err.code !== 'ENOENT') {
			process.stderr.write('truncate: ' + f + ': ' + (err.code || 'I/O error') + '\n');
			status = 1;
			return next();
		}
		var want = sign === '+' ? current + base : sign === '-' ? Math.max(0, current - base) : base;
		var out = want <= current ? String(text).slice(0, want) : String(text) + new Array(want - current + 1).join('\0');
		fs.writeFile(f, out, function (e2) {
			if (e2) { process.stderr.write('truncate: ' + f + ': ' + (e2.code || 'I/O error') + '\n'); status = 1; }
			next();
		});
	});
})();
