#!/usr/bin/env node
// shuf — shuffle lines (or arguments with -e).
//
//   shuf [-n COUNT] [-e ARG...] [-i LO-HI] [FILE]
'use strict';
var fs = require('fs');

var count = 0, elems = null, range = null, file = null;
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-n') count = parseInt(argv[++i], 10) || 0;
	else if (a === '-e') { elems = argv.slice(i + 1); break; }
	else if (a === '-i') range = argv[++i];
	else if (a === '-z') { /* NUL separated: ignored */ }
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: shuf [-n COUNT] [-e ARG...] [-i LO-HI] [FILE]\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('shuf: unknown option ' + a + '\n'); process.exit(1); }
	else file = a;
}

function shuffle(list) {
	for (var i = list.length - 1; i > 0; i--) {
		var j = Math.floor(Math.random() * (i + 1));
		var t = list[i]; list[i] = list[j]; list[j] = t;
	}
	return list;
}

function emit(list) {
	shuffle(list);
	if (count > 0) list = list.slice(0, count);
	// one write, then exit from its callback: process.exit() right after a
	// write can drop buffered output
	process.stdout.write(list.join('\n') + (list.length ? '\n' : ''), function () {
		process.exit(0);
	});
}

if (elems) { emit(elems.slice()); }
else if (range) {
	var m = /^(\d+)-(\d+)$/.exec(range);
	if (!m) { process.stderr.write('shuf: invalid range\n'); process.exit(1); }
	var list = [];
	for (var n = parseInt(m[1], 10); n <= parseInt(m[2], 10); n++) list.push(String(n));
	emit(list);
} else if (!file || file === '-') {
	var chunks = [];
	process.stdin.on('data', function (c) { chunks.push(String(c)); });
	process.stdin.on('end', function () {
		var ls = chunks.join('').split('\n');
		if (ls.length && ls[ls.length - 1] === '') ls.pop();
		emit(ls);
	});
	process.stdin.resume();
} else {
	fs.readFile(file, 'utf8', function (err, text) {
		if (err) { process.stderr.write('shuf: ' + file + ': ' + (err.code || err.message) + '\n'); process.exit(1); }
		var ls = String(text).split('\n');
		if (ls.length && ls[ls.length - 1] === '') ls.pop();
		emit(ls);
	});
}
