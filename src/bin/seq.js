#!/usr/bin/env node
'use strict';
var a = process.argv.slice(2).map(Number);
var first = 1, step = 1, last;
if (a.length === 1) { last = a[0]; }
else if (a.length === 2) { first = a[0]; last = a[1]; }
else if (a.length >= 3) { first = a[0]; step = a[1]; last = a[2]; }
else { process.stderr.write('usage: seq [first [step]] last\n'); process.exit(1); }
if (!isFinite(first) || !isFinite(last) || !isFinite(step) || step === 0) process.exit(1);
var out = '';
for (var v = first; step > 0 ? v <= last : v >= last; v += step)
	out += v + '\n';
process.stdout.write(out);
process.exit(0);
