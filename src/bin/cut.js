#!/usr/bin/env node
// cut — -d DELIM -f LIST and -c LIST (ranges like 1,3-5).
'use strict';

var fs = require('fs');
var args = process.argv.slice(2);
var delim = '\t', fields = null, chars = null, files = [];

for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (a === '-d') { delim = args[++i]; }
	else if (a.slice(0, 2) === '-d') { delim = a.slice(2); }
	else if (a === '-f') { fields = args[++i]; }
	else if (a.slice(0, 2) === '-f') { fields = a.slice(2); }
	else if (a === '-c') { chars = args[++i]; }
	else if (a.slice(0, 2) === '-c') { chars = a.slice(2); }
	else if (a === '-s') { /* suppress lines without delimiter: default off */ }
	else if (a.charAt(0) === '-') { process.stderr.write('cut: invalid option "' + a + '"\n'); process.exit(2); }
	else files.push(a);
}
if (fields === null && chars === null) {
	process.stderr.write('usage: cut -d DELIM -f LIST [FILE...]\n   or: cut -c LIST [FILE...]\n');
	process.exit(1);
}

function parseList(spec) {
	var out = [];
	spec.split(',').forEach(function (part) {
		var m = /^(\d+)-(\d+)$/.exec(part);
		if (m) {
			for (var n = +m[1]; n <= +m[2]; n++) out.push(n);
		} else if (/^\d+$/.test(part)) {
			out.push(+part);
		}
	});
	return out;
}

var list = parseList(fields !== null ? fields : chars);

function applyLine(line) {
	if (chars !== null) {
		var s = '';
		list.forEach(function (n) { s += line.charAt(n - 1); });
		return s;
	}
	var parts = line.split(delim);
	var s = list.map(function (n) { return parts[n - 1] === undefined ? '' : parts[n - 1]; }).join(delim);
	return s;
}

function processText(text) {
	var lines = String(text).split('\n');
	if (lines.length && lines[lines.length - 1] === '') lines.pop();
	process.stdout.write(lines.map(applyLine).join('\n') + (lines.length ? '\n' : ''));
}

function finish() { process.stdout.write('', function () { process.exit(0); }); }

if (!files.length) {
	var buf = '';
	process.stdin.on('data', function (c) { buf += String(c); });
	process.stdin.on('end', function () { processText(buf); finish(); });
} else {
	var all = '', left = files.length, code = 0;
	files.forEach(function (f) {
		fs.readFile(f, 'utf-8', function (err, text) {
			if (err) { process.stderr.write('cut: ' + f + ': No such file or directory\n'); code = 1; }
			else all += text;
			if (--left === 0) { processText(all); process.stdout.write('', function () { process.exit(code); }); }
		});
	});
}
