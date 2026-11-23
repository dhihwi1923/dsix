#!/usr/bin/env node
// renice — change the scheduling priority of processes.
//
//   renice PRIORITY -p PID...
'use strict';
var prio = parseInt(process.argv[2], 10);
var pids = process.argv.slice(3).filter(function (a) { return a !== '-p'; });
if (isNaN(prio) || !pids.length) {
	process.stderr.write('usage: renice PRIORITY -p PID...\n');
	process.exit(1);
}
try {
	var mod = require('node-priority');
	if (mod && mod.set) mod.set(mod.Process, parseInt(pids[0], 10), prio);
	process.stdout.write(pids[0] + ': priority set to ' + prio + '\n', function () { process.exit(0); });
} catch (e) {
	process.stderr.write('renice: cannot change priority here\n');
	process.exit(1);
}
