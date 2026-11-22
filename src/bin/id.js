#!/usr/bin/env node
// id — identity, read back from /proc/self/status (which the kernel fills
// from the process's environment).
'use strict';
var fs = require('fs');

function nameFor(uid, cb) {
	fs.readFile('/etc/passwd', 'utf-8', function (err, text) {
		if (err) return cb(null);
		var found = null;
		String(text).split('\n').forEach(function (line) {
			var f = line.split(':');
			if (f.length > 3 && f[2] === String(uid)) found = f[0];
		});
		cb(found);
	});
}

fs.readFile('/proc/self/status', 'utf-8', function (err, text) {
	var uid = -1, gid = -1;
	if (!err && text) {
		String(text).split('\n').forEach(function (line) {
			var m = /^Uid:\s+(\d+)/.exec(line);
			if (m) uid = m[1];
			var g = /^Gid:\s+(\d+)/.exec(line);
			if (g) gid = g[1];
		});
	}
	if (uid < 0) {
		uid = process.env.BROWSIX_UID || '1000';
		gid = process.env.BROWSIX_GID || '1000';
	}
	nameFor(uid, function (name) {
		var who = name ? name : '?';
		var out = 'uid=' + uid + '(' + who + ') gid=' + gid + '(' + who +
			') groups=' + gid + '(' + who + ')\n';
		process.stdout.write(out, function () { process.exit(0); });
	});
});
