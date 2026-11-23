#!/usr/bin/env node
// printenv — print environment variables.
'use strict';
var names = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
var out = '', code = 0;
if (!names.length) {
	Object.keys(process.env).sort().forEach(function (k) {
		out += k + '=' + process.env[k] + '\n';
	});
} else {
	names.forEach(function (n) {
		if (process.env[n] === undefined) code = 1;
		else out += process.env[n] + '\n';
	});
}
// exit from the write callback: exiting right after a write can drop it
process.stdout.write(out, function () { process.exit(code); });
