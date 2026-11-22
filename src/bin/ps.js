#!/usr/bin/env node
// ps — list processes, from the kernel's /proc/ps.
'use strict';
var fs = require('fs');

fs.readFile('/proc/ps', 'utf-8', function (err, text) {
	if (err) {
		process.stderr.write('ps: cannot read /proc/ps\n');
		process.exit(1);
	}
	var lines = String(text).split('\n').filter(function (l) { return l.trim(); });
	process.stdout.write('  PID  PPID  PGID  STAT     COMMAND\n');
	lines.forEach(function (l) {
		var p = l.split(' ');
		var pid = p.shift(), ppid = p.shift(), pgid = p.shift(), st = p.shift();
		var cmd = p.join(' ');
		process.stdout.write(
			('     ' + pid).slice(-5) + ' ' + ('    ' + ppid).slice(-5) + ' ' +
			('    ' + pgid).slice(-5) + '  ' + (st + '       ').slice(0, 8) + ' ' + cmd + '\n');
	});
	process.exit(0);
});
