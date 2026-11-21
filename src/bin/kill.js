#!/usr/bin/env node
// kill — deliver a signal through the kernel's /proc/kill.
'use strict';
var fs = require('fs');

var args = process.argv.slice(2);
var sig = 'TERM';
if (args[0] === '-l') {
	process.stdout.write('HUP INT QUIT KILL USR1 USR2 PIPE ALRM TERM CHLD CONT STOP TSTP TTIN TTOU WINCH\n');
	process.exit(0);
}
if (args[0] && args[0].charAt(0) === '-') {
	sig = args.shift().slice(1);
}
if (!args.length) {
	process.stderr.write('usage: kill [-SIGNAL] pid...\n');
	process.exit(1);
}
var left = args.length;
var code = 0;
args.forEach(function (pid) {
	fs.writeFile('/proc/kill', pid + ' ' + sig, function (err) {
		if (err) {
			process.stderr.write('kill: ' + pid + ': no such process\n');
			code = 1;
		}
		if (--left === 0)
			process.exit(code);
	});
});
