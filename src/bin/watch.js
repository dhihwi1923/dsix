#!/usr/bin/env node
// watch — run a command repeatedly and show its output.
//
//   watch [-n SECONDS] [-t] COMMAND [ARGS...]
'use strict';
var child_process = require('child_process');
var fs = require('fs');

var interval = 2, noTitle = false;
var argv = process.argv.slice(2);
while (argv.length && argv[0].charAt(0) === '-') {
	if (argv[0] === '-n') { interval = parseFloat(argv[1]) || 2; argv.splice(0, 2); }
	else if (argv[0] === '-t') { noTitle = true; argv.shift(); }
	else if (argv[0] === '-h' || argv[0] === '--help') {
		process.stdout.write('usage: watch [-n SECONDS] [-t] COMMAND [ARGS...]\n');
		process.exit(0);
	} else break;
}
if (!argv.length) {
	process.stderr.write('usage: watch [-n SECONDS] COMMAND [ARGS...]\n');
	process.exit(1);
}

var title = argv.join(' ');
var running = false;

function ttySize(cb) {
	fs.readFile('/proc/tty/size', 'utf8', function (e, t) {
		if (e) return cb(24, 80);
		var p = String(t).trim().split(/\s+/);
		cb(parseInt(p[0], 10) || 24, parseInt(p[1], 10) || 80);
	});
}

function run() {
	if (running) return;
	running = true;
	ttySize(function () {
		if (!noTitle) {
			process.stdout.write('\x1b[H\x1b[2J' + 'Every ' + interval.toFixed(1) + 's: ' + title +
				'\x1b[0m\r\n\r\n');
		} else {
			process.stdout.write('\x1b[H\x1b[2J');
		}
		var c = child_process.spawn(argv[0], argv.slice(1), { stdio: [0, 1, 2] });
		c.on('exit', function () {
			running = false;
			setTimeout(run, interval * 1000);
		});
	});
}

function raw(on, cb) {
	if (!on) {
		return fs.writeFile('/proc/tty/icanon', '1', function () {
			fs.writeFile('/proc/tty/echo', '1', function () { cb && cb(); });
		});
	}
	fs.writeFile('/proc/tty/icanon', '0', function () {
		fs.writeFile('/proc/tty/echo', '0', function () { cb && cb(); });
	});
}

raw(true, function () {
	run();
	process.stdin.on('data', function (c) {
		var s = String(c);
		if (s.indexOf('q') >= 0 || s.indexOf('\x03') >= 0) {
			raw(false, function () { process.exit(0); });
		}
	});
	process.stdin.resume();
});
