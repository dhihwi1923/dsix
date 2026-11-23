#!/usr/bin/env node
// killall — signal processes by exact name.
//
//   killall [-SIGNAL] NAME...
'use strict';
var fs = require('fs');

var signal = 15, names = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (/^-\d+$/.test(a)) signal = parseInt(a.slice(1), 10);
	else if (/^-(TERM|KILL|INT|HUP|QUIT|USR1|USR2)$/.test(a)) {
		signal = { TERM: 15, KILL: 9, INT: 2, HUP: 1, QUIT: 3, USR1: 10, USR2: 12 }[a.slice(1)];
	} else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: killall [-SIGNAL] NAME...\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('killall: unknown option ' + a + '\n'); process.exit(1); }
	else names.push(a);
}
if (!names.length) { process.stderr.write('usage: killall NAME...\n'); process.exit(1); }

fs.readdir('/proc', function (err, entries) {
	var pids = (entries || []).filter(function (e) { return /^[0-9]+$/.test(e); }).map(Number);
	var left = pids.length, killed = 0, pending = [];
	if (!left) process.exit(1);
	pids.forEach(function (pid) {
		fs.readFile('/proc/' + pid + '/comm', 'utf-8', function (e, t) {
			var comm = e ? '' : String(t).trim();
			if (names.indexOf(comm) >= 0) pending.push(pid);
			if (--left === 0) {
				if (!pending.length) process.exit(1);
				var togo = pending.length;
				pending.forEach(function (p) {
					fs.writeFile('/proc/kill', p + ' ' + signal, function () {
						killed++;
						if (--togo === 0) process.exit(killed ? 0 : 1);
					});
				});
			}
		});
	});
});
