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

// UTF-8 length without Buffer.byteLength (which the shim may not have)
function utf8Len(text) {
	var n = 0;
	for (var i = 0; i < text.length; i++) {
		var c = text.codePointAt(i);
		if (c > 0xffff) i++;
		n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
	}
	return n;
}

function count(text, nbytes) {
	var lines = 0, words = 0, bytes = (nbytes === undefined) ? utf8Len(text) : nbytes;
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

function emitCount(text, nbytes, label) {
	var r = count(text, nbytes);
	totals.lines += r.lines; totals.words += r.words; totals.bytes += r.bytes;
	emit(r, files.length > 1 ? label : null);
	done();
}

function one(name) {
	var isStdin = !name || name === '-';
	if (isStdin) {
		// one stdin can be counted once; `wc -c < file` is the common case
		var buf = '', n = 0;
		process.stdin.on('data', function (c) {
			if (c && typeof c !== 'string' && typeof c.length === 'number') {
				n += c.length;
				buf += (c.toString ? c.toString('utf8') : String(c));
			} else {
				buf += String(c);
				n += utf8Len(String(c));
			}
		});
		process.stdin.on('end', function () { emitCount(buf, n, '-'); });
		return;
	}
	// binary read: -c counts bytes, and a file is not required to be UTF-8
	fs.readFile(name, function (err, data) {
		if (err) {
			process.stderr.write('wc: ' + name + ': No such file or directory\n');
			code = 1;
			return done();
		}
		var text, nbytes;
		if (data && typeof data !== 'string' && typeof data.length === 'number') {
			nbytes = data.length;
			text = (data.toString ? data.toString('utf8') : String(data));
		} else {
			text = String(data);
			nbytes = undefined;
		}
		emitCount(text, nbytes, name);
	});
}

if (!files.length) one(null);
else files.forEach(one);
