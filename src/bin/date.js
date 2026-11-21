#!/usr/bin/env node
'use strict';
var d = new Date();
var args = process.argv.slice(2);
if (args[0] === '+%s') {
	process.stdout.write(Math.floor(d.getTime() / 1000) + '\n');
	process.exit(0);
}
var pad = function (n) { return (n < 10 ? '0' : '') + n; };
process.stdout.write(
	d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
	pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + '\n');
process.exit(0);
