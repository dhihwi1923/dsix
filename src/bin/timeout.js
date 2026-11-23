#!/usr/bin/env node
// timeout — run a command with a time limit.
//
//   timeout [-s SIGNAL] SECONDS COMMAND [ARGS...]
'use strict';
var child_process = require('child_process');
var fs = require('fs');

var argv = process.argv.slice(2);
var signal = 15;
var secs = null;
while (argv.length && argv[0].charAt(0) === '-') {
	if (argv[0] === '-s') { argv.shift(); signal = argv.shift(); }
	else if (argv[0] === '-k') { argv.splice(0, 2); }
	else break;
}
secs = parseFloat(argv.shift());
if (isNaN(secs) || !argv.length) {
	process.stderr.write('usage: timeout [-s SIGNAL] SECONDS COMMAND [ARGS...]\n');
	process.exit(125);
}

var c = child_process.spawn(argv[0], argv.slice(1), { stdio: [0, 1, 2] });

// browser-node fills in .pid asynchronously and has no kill(), so poll for
// the pid and signal through the kernel
var childPid = 0;
var pidPoll = setInterval(function () {
	if (c.pid) { childPid = c.pid; clearInterval(pidPoll); }
}, 20);

var timer = setTimeout(function () {
	clearInterval(pidPoll);
	if (!childPid) childPid = c.pid;
	if (childPid)
		fs.writeFile('/proc/kill', String(childPid) + ' ' + signal, function () {});
	// don't rely on the exit event arriving after a kill
	setTimeout(function () { process.exit(124); }, 300);
}, secs * 1000);

c.on('exit', function (code, sig) {
	clearTimeout(timer);
	if (sig) process.exit(128 + (typeof sig === 'number' ? sig : 15));
	process.exit(code === null || code === undefined ? 1 : code);
});
c.on('error', function () {
	clearTimeout(timer);
	process.exit(127);
});
