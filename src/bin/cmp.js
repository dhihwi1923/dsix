#!/usr/bin/env node
// cmp — compare two files byte by byte.
//
//   cmp [-s] [-l] FILE1 FILE2
'use strict';
var fs = require('fs');

var silent = false, verbose = false, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-s') silent = true;
	else if (a === '-l') verbose = true;
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: cmp [-s] [-l] FILE1 FILE2\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('cmp: unknown option ' + a + '\n'); process.exit(2); }
	else files.push(a);
}
if (files.length < 2) { process.stderr.write('usage: cmp FILE1 FILE2\n'); process.exit(2); }

function readAll(f, cb) {
	if (f === '-') {
		var chunks = [];
		process.stdin.on('data', function (c) { chunks.push(String(c)); });
		process.stdin.on('end', function () { cb(null, chunks.join('')); });
		process.stdin.resume();
		return;
	}
	fs.readFile(f, 'utf8', cb);
}

readAll(files[0], function (e1, t1) {
	if (e1) { process.stderr.write('cmp: ' + files[0] + ': ' + (e1.code || e1.message) + '\n'); process.exit(2); }
	readAll(files[1], function (e2, t2) {
		if (e2) { process.stderr.write('cmp: ' + files[1] + ': ' + (e2.code || e2.message) + '\n'); process.exit(2); }
		var a = String(t1), b = String(t2);
		var n = Math.min(a.length, b.length);
		var diffs = 0, first = -1;
		for (var i = 0; i < n; i++) {
			if (a.charCodeAt(i) !== b.charCodeAt(i)) {
				diffs++;
				if (first < 0) first = i;
				if (verbose && !silent)
					process.stdout.write((i + 1) + ' ' + a.charCodeAt(i).toString(8) + ' ' + b.charCodeAt(i).toString(8) + '\n');
			}
		}
		var eof = a.length !== b.length;
		if (!silent) {
			if (first >= 0) process.stdout.write(files[0] + ' ' + files[1] + ' differ: byte ' + (first + 1) + ', line ' + (a.slice(0, first).split('\n').length) + '\n');
			else if (eof) process.stdout.write('cmp: EOF on ' + (a.length < b.length ? files[0] : files[1]) + '\n');
		}
		process.exit(first >= 0 || eof ? 1 : 0);
	});
});
