#!/usr/bin/env node
// pgrep — look up processes by name (or full command line with -f).
//
//   pgrep [-f] [-l] [-n] [-o] [-x] PATTERN
'use strict';
var fs = require('fs');

var full = false, list = false, newest = false, oldest = false, exact = false;
var pattern = null;
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-f') full = true;
	else if (a === '-l') list = true;
	else if (a === '-n') newest = true;
	else if (a === '-o') oldest = true;
	else if (a === '-x') exact = true;
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: pgrep [-f] [-l] [-n] [-o] [-x] PATTERN\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') {
		process.stderr.write('pgrep: unknown option ' + a + '\n');
		process.exit(2);
	} else pattern = a;
}
if (!pattern) {
	process.stderr.write('usage: pgrep [-f] [-l] PATTERN\n');
	process.exit(2);
}
var re = new RegExp(exact ? '^' + pattern + '$' : pattern);

fs.readdir('/proc', function (err, entries) {
	var pids = (entries || []).filter(function (e) { return /^[0-9]+$/.test(e); })
		.map(Number).sort(function (a, b) { return a - b; });
	var hits = [];
	var left = pids.length;
	if (!left) process.exit(1);

	function report() {
		if (!hits.length) process.exit(1);
		if (newest) hits = [hits[hits.length - 1]];
		if (oldest) hits = [hits[0]];
		var out = '';
		hits.forEach(function (h) {
			out += String(h.pid) + (list ? ' ' + h.comm : '') + '\n';
		});
		process.stdout.write(out, function () { process.exit(0); });
	}

	pids.forEach(function (pid) {
		fs.readFile('/proc/' + pid + '/comm', 'utf-8', function (e, t) {
			var comm = e ? '' : String(t).trim();
			var finish = function (hay) {
				if (re.test(hay)) hits.push({ pid: pid, comm: comm });
				if (--left === 0) report();
			};
			if (!full) return finish(comm);
			fs.readFile('/proc/' + pid + '/cmdline', 'utf-8', function (e2, t2) {
				finish(e2 ? comm : (String(t2).replace(/\0/g, ' ').trim() || comm));
			});
		});
	});
});
