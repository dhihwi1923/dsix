#!/usr/bin/env node
// pidof — print the pids of the named programs.
'use strict';
var fs = require('fs');

var names = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
if (!names.length) {
	process.stderr.write('usage: pidof PROGRAM...\n');
	process.exit(1);
}
var wanted = {};
names.forEach(function (n) { wanted[n] = true; });

fs.readdir('/proc', function (err, entries) {
	var pids = (entries || []).filter(function (e) { return /^[0-9]+$/.test(e); });
	var found = [];
	var left = pids.length;
	if (!left) { process.exit(1); }
	pids.forEach(function (pid) {
		fs.readFile('/proc/' + pid + '/comm', 'utf-8', function (e, text) {
			if (!e && wanted[String(text).trim()]) found.push(Number(pid));
			if (--left === 0) {
				found.sort(function (a, b) { return a - b; });
				if (!found.length) process.exit(1);
				process.stdout.write(found.join(' ') + '\n', function () { process.exit(0); });
			}
		});
	});
});
