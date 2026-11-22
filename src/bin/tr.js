#!/usr/bin/env node
// tr — translate or delete characters (ASCII ranges supported).
'use strict';
var args = process.argv.slice(2);
var del = false, squeeze = false;
while (args.length && args[0].charAt(0) === '-' && args[0].length > 1) {
	if (args[0].indexOf('d') > 0) del = true;
	if (args[0].indexOf('s') > 0) squeeze = true;
	args.shift();
}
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

// -s squeezes runs of the characters in SET1
var squeezeSet = {};
if (squeeze) (set2.length ? set2 : set1).forEach(function (c) { squeezeSet[c] = true; });

var out = '';
process.stdin.on('data', function (chunk) {
	var s = String(chunk);
	for (var i = 0; i < s.length; i++) {
		var c = s.charAt(i);
		var emit = c;
		if (c in map) {
			if (map[c] === null) continue;  // -d
			emit = map[c];
		}
		if (squeeze && squeezeSet[emit] && out.charAt(out.length - 1) === emit)
			continue;
		out += emit;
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
