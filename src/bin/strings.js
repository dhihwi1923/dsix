#!/usr/bin/env node
// strings — print the printable runs in a file.
//
//   strings [-n MINLEN] [-a] [FILE...]
'use strict';
var fs = require('fs');

var minlen = 4, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-n' || a === '-a') {
		if (a === '-n') minlen = parseInt(argv[++i], 10) || 4;
	} else if (/^-n\d+$/.test(a)) minlen = parseInt(a.slice(2), 10);
	else if (a === '--') files = files.concat(argv.slice(i + 1));
	else if (a.charAt(0) === '-') {
		process.stderr.write('strings: unknown option ' + a + '\n');
		process.exit(1);
	} else files.push(a);
}
if (!files.length) files = ['-'];

function extract(text) {
	var runs = [];
	var cur = '';
	for (var i = 0; i < text.length; i++) {
		var c = text.charCodeAt(i);
		if (c === 9 || (c >= 32 && c < 127)) {
			cur += String.fromCharCode(c);
		} else {
			if (cur.length >= minlen) runs.push(cur);
			cur = '';
		}
	}
	if (cur.length >= minlen) runs.push(cur);
	return runs;
}

var queue = files.slice();
(function next() {
	var f = queue.shift();
	if (!f) return process.exit(process.exitCode || 0);
	var handle = function (text) {
		extract(String(text)).forEach(function (s) { process.stdout.write(s + '\n'); });
		next();
	};
	if (f === '-') {
		var chunks = [];
		process.stdin.on('data', function (c) { chunks.push(String(c)); });
		process.stdin.on('end', function () { handle(chunks.join('')); });
		process.stdin.resume();
		return;
	}
	fs.readFile(f, 'utf8', function (err, text) {
		if (err) {
			process.stderr.write('strings: ' + f + ': ' + (err.code || err.message) + '\n');
			process.exitCode = 1;
			return next();
		}
		handle(text);
	});
})();
