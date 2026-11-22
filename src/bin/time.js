#!/usr/bin/env node
// time — run a command and report how long it took.
//
// dash has no `time` keyword (that is a bash/ksh extension), and the
// shell here is a prebuilt Emscripten blob, so there is no C source to
// add one to.  This is the next best thing: an ordinary program that
// forks the command and waits for it, which covers `time ls`,
// `time ls | wc -l` and `time sh -c '...'`.
//
// Only "real" is reported.  There is no rusage in this kernel (wait4
// ignores its rusage argument) and JavaScript cannot read CPU time, so
// printing "user"/"sys" would be a lie.

'use strict';

var child_process = require('child_process');

var argv = process.argv.slice(2);
var posix = false;

// only time(1)'s own options are parsed: everything after the command
// word belongs to the command, even if it starts with '-'
while (argv.length && argv[0].charAt(0) === '-' && argv[0] !== '--') {
	if (argv[0] === '-p') posix = true;
	else if (argv[0] === '-h' || argv[0] === '--help') {
		process.stderr.write('usage: time [-p] command [arguments...]\n');
		process.exit(0);
	} else break;
	argv = argv.slice(1);
}
if (argv.length && argv[0] === '--') argv = argv.slice(1);

if (!argv.length) {
	process.stderr.write('usage: time [-p] command [arguments...]\n');
	process.exit(2);
}

function format(ms) {
	if (posix)
		return 'real ' + (ms / 1000).toFixed(2) + '\n';
	var m = Math.floor(ms / 60000);
	var s = (ms % 60000) / 1000;
	return 'real ' + m + 'm' + s.toFixed(3).replace(/\.?0+$/, '') + 's\n';
}

var t0 = Date.now();
var child = child_process.spawn(argv[0], argv.slice(1), { stdio: [0, 1, 2] });

var reported = false;
child.on('error', function (err) {
	reported = true;
	// spawn() surfaces a failed PATH lookup as "spawn NAME -128"
	var why = /ENOENT|spawn .* -128|not found/.test(String(err)) ? 'not found' : String(err);
	process.stderr.write('time: ' + argv[0] + ': ' + why + '\n', function () {
		process.exit(127);
	});
});

child.on('exit', function (code, signal) {
	if (reported) return;
	var elapsed = Date.now() - t0;
	var status;
	if (code === -128) {
		// spawn() reports a failed PATH lookup this way
		process.stderr.write('time: ' + argv[0] + ': not found\n', function () {
			process.exit(127);
		});
		return;
	}
	if (signal > 0) status = 128 + signal;
	else status = code || 0;
	process.stderr.write(format(elapsed), function () {
		process.exit(status);
	});
});
