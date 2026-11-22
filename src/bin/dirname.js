#!/usr/bin/env node
'use strict';
var a = process.argv.slice(2);
if (!a.length) { process.stderr.write('usage: dirname PATH\n'); process.exit(1); }
var p = a[0].replace(/\/+$/, '');
var idx = p.lastIndexOf('/');
var d = idx < 0 ? '.' : (idx === 0 ? '/' : p.slice(0, idx));
process.stdout.write(d + '\n');
process.exit(0);
