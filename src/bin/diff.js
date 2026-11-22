#!/usr/bin/env node
// diff — line diff in normal format.  Files are small, so a classic
// LCS table is plenty.
'use strict';

var fs = require('fs');
var args = process.argv.slice(2);
var files = args.filter(function (a) { return a.charAt(0) !== '-'; });
if (files.length !== 2) {
	process.stderr.write('usage: diff FILE1 FILE2\n');
	process.exit(2);
}

function lcsTable(a, b) {
	var n = a.length, m = b.length;
	var t = [];
	for (var i = 0; i <= n; i++) t.push(new Array(m + 1).fill(0));
	for (var i2 = n - 1; i2 >= 0; i2--) {
		for (var j2 = m - 1; j2 >= 0; j2--) {
			t[i2][j2] = a[i2] === b[j2]
				? t[i2 + 1][j2 + 1] + 1
				: Math.max(t[i2 + 1][j2], t[i2][j2 + 1]);
		}
	}
	return t;
}

function diff(a, b, nameA, nameB) {
	var t = lcsTable(a, b);
	var out = [];
	var i = 0, j = 0;
	var hunks = [];
	var cur = null;

	function flush() {
		if (cur && cur.lines.length) hunks.push(cur);
		cur = null;
	}

	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i] === b[j]) {
			flush();
			i++; j++;
			continue;
		}
		if (!cur) cur = { aStart: i + 1, aEnd: i, bStart: j + 1, bEnd: j, lines: [] };
		if (j < b.length && (i >= a.length || t[i][j + 1] >= t[i + 1][j])) {
			cur.bEnd = j + 1;
			cur.lines.push('> ' + b[j]);
			j++;
		} else {
			cur.aEnd = i + 1;
			cur.lines.push('< ' + a[i]);
			i++;
		}
	}
	flush();

	hunks.forEach(function (h) {
		var aPart, bPart;
		if (h.aEnd > h.aStart - 1 && h.bEnd > h.bStart - 1) {
			aPart = h.aStart === h.aEnd ? String(h.aStart) : h.aStart + ',' + h.aEnd;
			bPart = h.bStart === h.bEnd ? String(h.bStart) : h.bStart + ',' + h.bEnd;
			out.push(aPart + 'c' + bPart);
		} else if (h.bEnd > h.bStart - 1) {
			bPart = h.bStart === h.bEnd ? String(h.bStart) : h.bStart + ',' + h.bEnd;
			out.push(h.aStart + 'a' + bPart);
		} else {
			aPart = h.aStart === h.aEnd ? String(h.aStart) : h.aStart + ',' + h.aEnd;
			out.push(aPart + 'd' + h.bStart);
		}
		out = out.concat(h.lines);
	});
	return out;
}

fs.readFile(files[0], 'utf-8', function (e1, t1) {
	if (e1) { process.stderr.write('diff: ' + files[0] + ': No such file or directory\n'); process.exit(2); }
	fs.readFile(files[1], 'utf-8', function (e2, t2) {
		if (e2) { process.stderr.write('diff: ' + files[1] + ': No such file or directory\n'); process.exit(2); }
		function lines(t) {
			var l = String(t).split('\n');
			if (l.length && l[l.length - 1] === '') l.pop();
			return l;
		}
		var out = diff(lines(t1), lines(t2), files[0], files[1]);
		process.stdout.write(out.length ? out.join('\n') + '\n' : '',
			function () { process.exit(out.length ? 1 : 0); });
	});
});
