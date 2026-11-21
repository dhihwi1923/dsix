#!/usr/bin/env node
// tr — translate or delete characters (ASCII ranges supported).
'use strict';
var args = process.argv.slice(2);
var del = false;
if (args[0] === '-d') { del = true; args.shift(); }
var set1 = expand(args[0]);
var set2 = expand(args[1]);
if (del && !set1) { process.stderr.write('usage: tr -d SET1\n'); process.exit(1); }
if (!del && (!set1 || !set2)) {
	process.stderr.write('usage: tr SET1 SET2\n   or: tr -d SET1\n');
	process.exit(1);
}
var map = {};
for (var i = 0; i < set1.length; i++)
	map[set1[i]] = del ? null : (set2[i] !== undefined ? set2[i] : set2[set2.length - 1]);

var out = '';
process.stdin.on('data', function (chunk) {
	var s = String(chunk);
	for (var i = 0; i < s.length; i++) {
		var c = s.charAt(i);
		if (c in map) {
			if (map[c] !== null) out += map[c];
		} else {
			out += c;
		}
	}
});
process.stdin.on('end', function () {
	process.stdout.write(out, function () { process.exit(0); });
});

function expand(spec) {
	if (!spec) return [];
	var out = [];
	for (var i = 0; i < spec.length; i++) {
		if (spec.charAt(i + 1) === '-' && i + 2 < spec.length) {
			var from = spec.charCodeAt(i), to = spec.charCodeAt(i + 2);
			for (var c = from; c <= to; c++) out.push(String.fromCharCode(c));
			i += 2;
		} else {
			out.push(spec.charAt(i));
		}
	}
	return out;
}
