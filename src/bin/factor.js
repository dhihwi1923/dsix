#!/usr/bin/env node
// factor — print the prime factors of each number.
'use strict';
var nums = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
if (!nums.length) {
	process.stderr.write('usage: factor NUMBER...\n');
	process.exit(1);
}

function factor(n) {
	var out = [];
	var d = 2;
	while (n > 1 && d * d <= n) {
		while (n % d === 0) { out.push(d); n /= d; }
		d++;
	}
	if (n > 1) out.push(n);
	return out;
}

var lines = '';
nums.forEach(function (s) {
	var n = parseInt(s, 10);
	if (isNaN(n)) { process.stderr.write('factor: ' + s + ': not a number\n'); process.exitCode = 1; return; }
	if (n < 2) { lines += s + ':\n'; return; }
	lines += n + ': ' + factor(Math.abs(n)).join(' ') + '\n';
});
process.stdout.write(lines, function () { process.exit(process.exitCode || 0); });
