// fork() for Browsix — an approximation, not the real thing.
//
//   var fork = require('browsix-fork');
//   var pid = fork();
//   if (pid === 0) { /* child: continue from here */ }
//   else if (pid > 0) { /* parent: pid is the child's */ }
//
// There is no way to copy a JavaScript heap, so the "child" is a *new
// process running the same program from the top*.  That means:
//
//   * the child does NOT see the parent's variables (they are re-created)
//   * code before the fork() call runs twice (once per process)
//   * open fds, cwd and argv ARE inherited (the kernel does that)
//
// It is enough for the classic `pid = fork(); if (pid == 0) ...` shape, and
// for shell-like "run this in a subshell" patterns.  Disabled unless
// BROWSIX_FORK=1 (or the program passes {force: true}).
'use strict';
var child_process = require('child_process');

var CHILD_ENV = 'BROWSIX_FORK_CHILD';
var ENABLE_ENV = 'BROWSIX_FORK';

var children = {};
var nextPid = 1;

function enabled(opts) {
	if (opts && opts.force) return true;
	var v = process.env[ENABLE_ENV];
	return v === '1' || v === 'yes' || v === 'true';
}

/**
 * Returns
 *    0   in the child
 *   >0   in the parent (the child's pid)
 *   -1   on error (message in `fork.error`)
 */
function fork(opts) {
	if (process.env[CHILD_ENV] === '1') {
		// this process *is* the child: consume the marker so that a
		// grandchild starts fresh
		delete process.env[CHILD_ENV];
		return 0;
	}
	if (!enabled(opts)) {
		fork.error = 'fork: disabled — set BROWSIX_FORK=1 to enable the emulation';
		return -1;
	}
	var argv = process.argv.slice(1);
	if (!argv.length) {
		fork.error = 'fork: no program to re-execute';
		return -1;
	}
	var env = {};
	for (var k in process.env) env[k] = process.env[k];
	env[CHILD_ENV] = '1';

	var child;
	try {
		child = child_process.spawn(argv[0], argv.slice(1), {
			stdio: [0, 1, 2],
			env: env,
		});
	} catch (e) {
		fork.error = 'fork: ' + (e && e.message ? e.message : e);
		return -1;
	}
	var pid = child.pid || nextPid++;
	children[pid] = child;
	child.on('exit', function (code, signal) {
		if (children[pid]) children[pid].status = { code: code, signal: signal };
	});
	return pid;
}

/** Wait for a child; cb(status) with status = {code, signal}. */
function waitpid(pid, cb) {
	var c = children[pid];
	if (!c) {
		cb({ code: -1, signal: 0, error: 'no such child' });
		return;
	}
	if (c.status) return cb(c.status);
	c.on('exit', function (code, signal) {
		cb({ code: code, signal: signal });
	});
}

module.exports = fork;
module.exports.fork = fork;
module.exports.waitpid = waitpid;
