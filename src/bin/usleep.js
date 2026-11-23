#!/usr/bin/env node
// usleep — sleep for a fraction of a second.
'use strict';
var n = parseFloat(process.argv[2]);
if (isNaN(n) || n < 0) {
	process.stderr.write('usage: usleep MICROSECONDS\n');
	process.exit(1);
}
setTimeout(function () { process.exit(0); }, n / 1000);
