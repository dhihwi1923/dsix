#!/usr/bin/env node
'use strict';
var a = process.argv.slice(2);
if (!a.length) { process.stderr.write('usage: basename PATH [SUFFIX]\n'); process.exit(1); }
var p = a[0].replace(/\/+$/, '');
var base = p.split('/').pop() || '/';
if (a[1] && base.slice(-a[1].length) === a[1])
	base = base.slice(0, base.length - a[1].length);
process.stdout.write(base + '\n');
process.exit(0);
