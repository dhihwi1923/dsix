#!/usr/bin/env node
'use strict';
var fs = require('fs');

fs.readFile('/proc/self/status', 'utf-8', function (err, text) {
	var uid = -1;
	if (!err && text) {
		String(text).split('\n').forEach(function (line) {
			var m = /^Uid:\s+(\d+)/.exec(line);
			if (m) uid = m[1];
		});
	}
	var fallback = process.env.USER || 'browsix';
	fs.readFile('/etc/passwd', 'utf-8', function (e2, pw) {
		var name = null;
		if (!e2 && pw) {
			String(pw).split('\n').forEach(function (line) {
				var f = line.split(':');
				if (f.length > 3 && f[2] === String(uid)) name = f[0];
			});
		}
		process.stdout.write((name || fallback) + '\n', function () { process.exit(0); });
	});
});
