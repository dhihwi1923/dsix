#!/usr/bin/env node
// fork-demo — demonstrates the fork() emulation.
//
//   BROWSIX_FORK=1 fork-demo
//
// Two forks in a row: the first child and the second child each run the
// same program, but only the matching fork() call returns 0 in each.
'use strict';
var fork = require('browsix-fork');

var first = fork.fork();
if (first === 0) {
	process.stdout.write('child A: my fork index is 0\n');
	process.exit(0);
}
if (first < 0) {
	process.stdout.write((fork.error || 'fork failed') + '\n');
	process.exit(1);
}

var second = fork.fork();
if (second === 0) {
	process.stdout.write('child B: my fork index is 1\n');
	process.exit(0);
}
process.stdout.write('parent: children ' + first + ' and ' + second + '\n');
fork.waitpid(first, function (code, signal) {
	process.stdout.write('parent: first exited ' + code + '/' + signal + '\n');
	fork.waitpid(second, function (code2, signal2) {
		process.stdout.write('parent: second exited ' + code2 + '/' + signal2 + '\n');
		process.exit(0);
	});
});
