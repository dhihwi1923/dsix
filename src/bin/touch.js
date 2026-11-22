#!/usr/bin/env node
// touch — create empty files or update their timestamps.
'use strict';
var fs = require('fs');

var noCreate = false, files = [];
for (var i = 2; i < process.argv.length; i++) {
	var a = process.argv[i];
	if (a === '-c' || a === '--no-create') noCreate = true;
	else if (a === '-a' || a === '-m') continue;      // accepted, no-op
	else if (a === '--') files = files.concat(process.argv.slice(i + 1));
	else if (a.charAt(0) === '-') {
		process.stderr.write('touch: invalid option -- ' + a.slice(1) + '\n');
		process.exit(1);
	} else files.push(a);
}
if (!files.length) {
	process.stderr.write('usage: touch [-c] FILE...\n');
	process.exit(1);
}

var failed = 0;
function one(name, cb) {
	var done = function (err) {
		if (err) {
			if (noCreate && err.code === 'ENOENT') return cb();
			process.stderr.write('touch: ' + name + ': ' + (err.code || err.message || err) + '\n');
			failed = 1;
			return cb();
		}
		fs.utimes(name, new Date(), new Date(), function () { cb(); });
	};
	fs.open(name, noCreate ? 'r+' : 'a', function (err, fd) {
		if (err) return done(err);
		fs.close(fd, function () { done(null); });
	});
}
(function next() {
	var n = files.shift();
	if (!n) process.exit(failed);
	one(n, next);
})();
