#!/usr/bin/env node
// tail — last N lines.  Replaces the upstream version, which reads the
// whole stream into memory and miscounts on short reads.
'use strict';
var fs = require('fs');
var args = process.argv.slice(2);
var n = 10;
if (args[0] === '-n') { n = parseInt(args[1], 10); args = args.slice(2); }
else if (/^-\d+$/.test(args[0] || '')) { n = parseInt(args[0].slice(1), 10); args = args.slice(1); }
if (isNaN(n) || n < 0) n = 10;

function errtext(e) {
	if (e && e.message && e.message !== 'FS error') return e.message;
	return 'No such file or directory';
}

function tailOf(text) {
	var lines = text.split('\n');
	if (lines[lines.length - 1] === '') lines.pop();
	var out = lines.slice(Math.max(0, lines.length - n));
	return out.length ? out.join('\n') + '\n' : '';
}

function run() {
	if (!args.length || args[0] === '-') {
		var buf = '';
		process.stdin.on('data', function (c) { buf += String(c); });
		process.stdin.on('end', function () {
			process.stdout.write(tailOf(buf), function () { process.exit(0); });
		});
		return;
	}
	var all = '';
	var left = args.length;
	args.forEach(function (path) {
		fs.readFile(path, 'utf-8', function (err, text) {
			if (err) {
				process.stderr.write('tail: ' + path + ': ' + errtext(err) + '\n');
			} else {
				all += text;
			}
			if (--left === 0)
				process.stdout.write(tailOf(all), function () { process.exit(0); });
		});
	});
}
run();
