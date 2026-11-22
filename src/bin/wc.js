#!/usr/bin/env node
// wc — count lines, words, bytes: the same numbers and layout as the C
// version in src/c/wc.c (which is what the system uses once wasm tools
// take over).
'use strict';
var fs = require('fs');

var args = process.argv.slice(2);
var want = { l: false, w: false, c: false };
var files = [];
for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (a === '--') { files = files.concat(args.slice(i + 1)); break; }
	if (a.length > 1 && a.charAt(0) === '-') {
		for (var k = 1; k < a.length; k++) {
			if (a[k] === 'l' || a[k] === 'w' || a[k] === 'c') want[a[k]] = true;
			else { process.stderr.write("wc: invalid option -- '" + a[k] + "'\n"); process.exit(2); }
		}
	} else files.push(a);
}
if (!want.l && !want.w && !want.c) want.l = want.w = want.c = true;

var pad = function (n) {
	var s = String(n);
	while (s.length < 7) s = ' ' + s;
	return s;
};

function count(text) {
	var lines = 0, words = 0, bytes = text.length;
	var inword = false;
	for (var i = 0; i < text.length; i++) {
		var ch = text.charCodeAt(i);
		if (ch === 10) lines++;
		if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 11 || ch === 12) inword = false;
		else if (!inword) { inword = true; words++; }
	}
	return { lines: lines, words: words, bytes: bytes };
}

function emit(r, name) {
	var out = '';
	if (want.l) out += pad(r.lines);
	if (want.w) out += pad(r.words);
	if (want.c) out += pad(r.bytes);
	if (name) out += ' ' + name;
	process.stdout.write(out + '\n');
}

var totals = { lines: 0, words: 0, bytes: 0 };
var left = files.length ? files.length : 1;
var code = 0;

function done() {
	if (--left > 0) return;
	if (files.length > 1) emit(totals, 'total');
	process.stdout.write('', function () { process.exit(code); });
}

function one(name) {
	var isStdin = !name || name === '-';
	var read = isStdin
		? function (cb) {
			var buf = '';
			process.stdin.on('data', function (c) { buf += String(c); });
			process.stdin.on('end', function () { cb(null, buf); });
		}
		: function (cb) { fs.readFile(name, 'utf-8', cb); };
	read(function (err, text) {
		if (err) {
			process.stderr.write('wc: ' + name + ': No such file or directory\n');
			code = 1;
			return done();
		}
		var r = count(String(text));
		totals.lines += r.lines; totals.words += r.words; totals.bytes += r.bytes;
		emit(r, files.length > 1 ? (isStdin ? '-' : name) : null);
		done();
	});
}

if (!files.length) one(null);
else files.forEach(one);
