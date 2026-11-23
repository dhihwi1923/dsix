#!/usr/bin/env node
// pkill — signal processes by name.
//
//   pkill [-f] [-SIGNAL] PATTERN
'use strict';
var fs = require('fs');

var full = false, signal = 15, pattern = null;
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-f') full = true;
	else if (a === '-9' || a === '-KILL') signal = 9;
	else if (a === '-TERM') signal = 15;
	else if (a === '-1' || a === '-HUP') signal = 1;
	else if (a === '-2' || a === '-INT') signal = 2;
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: pkill [-f] [-SIGNAL] PATTERN\n');
		process.exit(0);
	} else if (a.charAt(0) === '-' && !isNaN(parseInt(a.slice(1), 10))) signal = parseInt(a.slice(1), 10);
	else if (a.charAt(0) === '-') { process.stderr.write('pkill: unknown option ' + a + '\n'); process.exit(2); }
	else pattern = a;
}
if (!pattern) {
	process.stderr.write('usage: pkill [-f] [-9] PATTERN\n');
	process.exit(2);
}
var re = new RegExp(pattern);
var self = process.pid;

fs.readdir('/proc', function (err, entries) {
	var pids = (entries || []).filter(function (e) { return /^[0-9]+$/.test(e); }).map(Number);
	var left = pids.length, killed = 0;
	if (!left) process.exit(1);
	pids.forEach(function (pid) {
		if (pid === self) { if (--left === 0) done(); return; }
		fs.readFile('/proc/' + pid + '/comm', 'utf-8', function (e, t) {
			var comm = e ? '' : String(t).trim();
			var finish = function (hay) {
				if (!re.test(hay)) { if (--left === 0) done(); return; }
				// go through the kernel's /proc/kill, like kill(1): the JS
				// process object has no kill() here
				fs.writeFile('/proc/kill', pid + ' ' + signal, function () {
					killed++;
					if (--left === 0) done();
				});
			};
			if (!full) return finish(comm);
			fs.readFile('/proc/' + pid + '/cmdline', 'utf-8', function (e2, t2) {
				finish(e2 ? comm : (String(t2).replace(/\0/g, ' ').trim() || comm));
			});
		});
	});
	function done() { process.exit(killed ? 0 : 1); }
});
