#!/usr/bin/env node
// realpath — resolve . / .. / repeated slashes against the cwd.
'use strict';
var a = process.argv.slice(2);
if (!a.length) { process.stderr.write('usage: realpath PATH\n'); process.exit(1); }
var p = a[0];
if (p.charAt(0) !== '/') p = (process.env.PWD || '/') + '/' + p;
var parts = p.split('/');
var out = [];
parts.forEach(function (s) {
	if (s === '' || s === '.') return;
	if (s === '..') { out.pop(); return; }
	out.push(s);
});
process.stdout.write('/' + out.join('/') + '\n');
process.exit(0);
