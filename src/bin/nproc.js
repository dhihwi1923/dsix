#!/usr/bin/env node
// nproc — print the number of processing units available.
'use strict';
var fs = require('fs');
fs.readFile('/proc/cpuinfo', 'utf-8', function (err, text) {
	if (err) {
		process.stdout.write('1\n', function () { process.exit(0); });
		return;
	}
	var n = (String(text).match(/^processor\s*:/gm) || []).length;
	process.stdout.write((n || 1) + '\n', function () { process.exit(0); });
});
