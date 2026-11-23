#!/usr/bin/env node
// nice — run a command with an adjusted scheduling priority.
//
//   nice [-n ADJUST] COMMAND [ARGS...]
'use strict';
var child_process = require('child_process');

var adjust = 10;
var argv = process.argv.slice(2);
if (argv[0] === '-n') { adjust = parseInt(argv[1], 10) || 10; argv.splice(0, 2); }
if (!argv.length) {
	process.stderr.write('usage: nice [-n ADJUST] COMMAND [ARGS...]\n');
	process.exit(125);
}
// browser-node exposes setpriority through node-priority; a missing module
// just means we run at the default priority
try {
	var prio = require('node-priority');
	if (prio && prio.set) prio.set(prio.Process, 0, adjust);
} catch (e) { /* ignore */ }

var c = child_process.spawn(argv[0], argv.slice(1), { stdio: [0, 1, 2] });
c.on('exit', function (code, signal) {
	process.exit(signal ? 128 + 15 : (code === null || code === undefined ? 1 : code));
});
c.on('error', function () { process.exit(127); });
