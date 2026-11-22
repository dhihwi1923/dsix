#!/usr/bin/env node
// sort — line sorting with -r / -n / -u / -f, reading stdin or files.
// The upstream version treated "-r" as a file name.
'use strict';

var fs = require('fs');
var args = process.argv.slice(2);
var rev = false, num = false, uniq = false, fold = false;
var files = [];

for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (a.length > 1 && a.charAt(0) === '-') {
		for (var j = 1; j < a.length; j++) {
			switch (a.charAt(j)) {
				case 'r': rev = true; break;
				case 'n': case 'g': num = true; break;
				case 'u': uniq = true; break;
				case 'f': fold = true; break;
				default:
					process.stderr.write('sort: invalid option "' + a + '"\n');
					process.stdout.write('');
					process.exit(2);
			}
		}
	} else {
		files.push(a);
	}
}

function keyOf(line) {
	return fold ? line.toLowerCase() : line;
}

function compare(a, b) {
	if (num) {
		var x = parseFloat(a.replace(/^[^0-9+-]*/, ''));
		var y = parseFloat(b.replace(/^[^0-9+-]*/, ''));
		if (isNaN(x)) x = 0;
		if (isNaN(y)) y = 0;
		if (x !== y) return x - y;
		return 0;
	}
	var ka = keyOf(a), kb = keyOf(b);
	return ka < kb ? -1 : (ka > kb ? 1 : 0);
}

function sortText(text) {
	var lines = String(text).split('\n');
	if (lines.length && lines[lines.length - 1] === '')
		lines.pop();
	lines.sort(compare);
	if (rev) lines.reverse();
	if (uniq) {
		var out = [];
		for (var i = 0; i < lines.length; i++) {
			if (i === 0 || keyOf(lines[i]) !== keyOf(lines[i - 1]))
				out.push(lines[i]);
		}
		lines = out;
	}
	return lines.length ? lines.join('\n') + '\n' : '';
}

function finish(text) {
	process.stdout.write(sortText(text), function () { process.exit(0); });
}

if (!files.length) {
	var buf = '';
	process.stdin.on('data', function (c) { buf += String(c); });
	process.stdin.on('end', function () { finish(buf); });
} else {
	var all = '';
	var left = files.length;
	var code = 0;
	files.forEach(function (f) {
		fs.readFile(f, 'utf-8', function (err, text) {
			if (err) {
				process.stderr.write('sort: ' + f + ': No such file or directory\n');
				code = 1;
			} else {
				all += text;
			}
			if (--left === 0) {
				process.stdout.write(sortText(all), function () { process.exit(code); });
			}
		});
	});
}
