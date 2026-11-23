#!/usr/bin/env node
// paste — merge lines of files side by side.
//
//   paste [-d DELIM] [-s] [FILE...]
'use strict';
var fs = require('fs');

var delim = '\t', serial = false, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-d') delim = argv[++i].replace(/\\t/g, '\t').replace(/\\n/g, '\n');
	else if (/^-d./.test(a)) delim = a.slice(2).replace(/\\t/g, '\t');
	else if (a === '-s') serial = true;
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: paste [-d DELIM] [-s] [FILE...]\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('paste: unknown option ' + a + '\n'); process.exit(1); }
	else files.push(a);
}
if (!files.length) files = ['-'];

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

var queue = files.slice();
var all = [];
(function next() {
	var f = queue.shift();
	if (!f) return output();
	readAll(f, function (err, text) {
		if (err) { process.stderr.write('paste: ' + f + ': ' + (err.code || err.message) + '\n'); process.exitCode = 1; return next(); }
		var ls = String(text).split('\n');
		if (ls.length && ls[ls.length - 1] === '') ls.pop();
		all.push(ls);
		next();
	});
})();

function output() {
	if (serial) {
		all.forEach(function (ls) { process.stdout.write(ls.join(delim) + '\n'); });
		return process.exit(process.exitCode || 0);
	}
	var max = 0;
	all.forEach(function (ls) { max = Math.max(max, ls.length); });
	for (var i = 0; i < max; i++) {
		var row = [];
		for (var j = 0; j < all.length; j++) row.push(all[j][i] === undefined ? '' : all[j][i]);
		process.stdout.write(row.join(delim) + '\n');
	}
	process.exit(process.exitCode || 0);
}
