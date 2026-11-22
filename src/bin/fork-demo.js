#!/usr/bin/env node
// fork-demo — shows the fork() emulation working (or explains why not).
//
// Run it with BROWSIX_FORK=1 to enable the emulation.
'use strict';
var fork = require('browsix-fork');

var pid = fork.fork();
if (pid < 0) {
	process.stdout.write((fork.error || 'fork failed') + '\n');
	process.exit(1);
}
if (pid === 0) {
	process.stdout.write('child: pid=0, my pid is ' + process.pid + '\n');
	process.exit(0);
}
process.stdout.write('parent: child pid=' + pid + '\n');
fork.waitpid(pid, function (status) {
	process.stdout.write('parent: child exited with ' + status.code + '\n');
	process.exit(0);
});
