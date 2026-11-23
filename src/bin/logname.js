#!/usr/bin/env node
// logname — print the login name.
'use strict';
var fs = require('fs');
fs.readFile('/proc/self/status', 'utf-8', function (err, text) {
	var uid = 0;
	if (!err) {
		var m = /Uid:\s+(\d+)/.exec(String(text));
		if (m) uid = parseInt(m[1], 10);
	}
	fs.readFile('/etc/passwd', 'utf-8', function (e2, passwd) {
		var name = null;
		if (!e2) {
			String(passwd).split('\n').forEach(function (line) {
				var f = line.split(':');
				if (f.length > 2 && parseInt(f[2], 10) === uid) name = f[0];
			});
		}
		if (!name) name = process.env.LOGNAME || process.env.USER || '';
		if (!name) { process.stderr.write('logname: no login name\n'); process.exit(1); }
		process.stdout.write(name + '\n', function () { process.exit(0); });
	});
});
