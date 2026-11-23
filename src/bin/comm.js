#!/usr/bin/env node
// comm — compare two sorted files line by line.
//
//   comm [-1] [-2] [-3] FILE1 FILE2
'use strict';
var fs = require('fs');

var show = { 1: true, 2: true, 3: true }, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (/^-[123]+$/.test(a)) a.slice(1).split('').forEach(function (d) { show[d] = false; });
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: comm [-123] FILE1 FILE2\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('comm: unknown option ' + a + '\n'); process.exit(1); }
	else files.push(a);
}
if (files.length < 2) { process.stderr.write('usage: comm FILE1 FILE2\n'); process.exit(1); }

function readLines(f, cb) {
	fs.readFile(f, 'utf8', function (err, text) {
		if (err) return cb(err);
		var ls = String(text).split('\n');
		if (ls.length && ls[ls.length - 1] === '') ls.pop();
		cb(null, ls);
	});
}

readLines(files[0], function (e1, a) {
	if (e1) { process.stderr.write('comm: ' + files[0] + ': ' + (e1.code || e1.message) + '\n'); process.exit(1); }
	readLines(files[1], function (e2, b) {
		if (e2) { process.stderr.write('comm: ' + files[1] + ': ' + (e2.code || e2.message) + '\n'); process.exit(1); }
		var i = 0, j = 0, out = [];
		while (i < a.length || j < b.length) {
			if (i < a.length && (j >= b.length || a[i] < b[j])) {
				if (show[1]) out.push(a[i]);
				i++;
			} else if (j < b.length && (i >= a.length || b[j] < a[i])) {
				if (show[2]) out.push((show[1] ? '\t' : '') + b[j]);
				j++;
			} else {
				if (show[3]) out.push((show[1] ? '\t' : '') + (show[2] ? '\t' : '') + a[i]);
				i++; j++;
			}
		}
		process.stdout.write(out.join('\n') + (out.length ? '\n' : ''));
		process.exit(0);
	});
});
