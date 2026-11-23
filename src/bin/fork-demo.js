#!/usr/bin/env node
// fork-demo — the fork() emulation, end to end.
//
//   BROWSIX_FORK=1 fork-demo
//
// fork() returns 0 in the child and the child's pid in the parent.  The
// child is a *new process running this program from the top* (a JavaScript
// heap cannot be copied), so the code before the call runs twice — that is
// the documented approximation.
'use strict';
var fork = require('browsix-fork');

function main() {
	var a = fork.fork();
	if (a === 0) {
		process.stdout.write('child A: index 0, working on /tmp/fork-a\n');
		setTimeout(function () { process.exit(0); }, 120);
		return;
	}
	if (a < 0) {
		process.stdout.write((fork.error || 'fork failed') + '\n');
		process.exit(1);
	}

	var b = fork.fork();
	if (b === 0) {
		process.stdout.write('child B: index 1, working on /tmp/fork-b\n');
		setTimeout(function () { process.exit(7); }, 200);
		return;
	}

	process.stdout.write('parent: children ' + a + ' and ' + b + '\n');
	// waitpid(-1) is "whichever child exits first"
	fork.waitpid(-1, function (code, signal) {
		process.stdout.write('parent: one child exited ' + code + '/' + signal + '\n');
		fork.waitpid(-1, function (code2, signal2) {
			process.stdout.write('parent: the other exited ' + code2 + '/' + signal2 + '\n');
			process.exit(0);
		});
	});
}

main();
