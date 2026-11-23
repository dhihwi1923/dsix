#!/usr/bin/env node
// readlink — print the target of a symbolic link, or canonicalize with -f.
'use strict';
var fs = require('fs');

var canonical = false, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-f' || a === '-e' || a === '-m') canonical = true;
	else if (a === '-n') { /* no trailing newline: ignored */ }
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: readlink [-f] FILE...\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('readlink: unknown option ' + a + '\n'); process.exit(1); }
	else files.push(a);
}
if (!files.length) { process.stderr.write('usage: readlink [-f] FILE...\n'); process.exit(1); }

var status = 0, out = '';
var queue = files.slice();
(function next() {
	var f = queue.shift();
	if (!f) {
		return process.stdout.write(out, function () { process.exit(status); });
	}
	if (!canonical) {
		fs.readlink(f, function (err, target) {
			if (err) {
				process.stderr.write('readlink: ' + f + ': ' + (err.code || 'No such file or directory') + '\n');
				status = 1;
			} else {
				out += String(target) + '\n';
			}
			next();
		});
		return;
	}
	var abs = f.charAt(0) === '/' ? f : (process.cwd() + '/' + f);
	var parts = abs.split('/');
	var resolved = [];
	parts.forEach(function (p) {
		if (p === '' || p === '.') return;
		if (p === '..') { resolved.pop(); return; }
		resolved.push(p);
	});
	out += '/' + resolved.join('/') + '\n';
	next();
})();
