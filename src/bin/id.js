#!/usr/bin/env node
// id — identity, read back from /proc/self/status (which the kernel fills
// from the process's environment).
//
// One uid can have several names in this system: `dsix` is the account and
// `browsix` is kept as a legacy alias with the same uid and home.  The name
// we logged in as (USER) wins over "first entry with this uid".
'use strict';
var fs = require('fs');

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

	fs.readFile('/etc/passwd', 'utf-8', function (e2, passwd) {
		var byUid = null, byName = null;
		var mine = process.env.USER || process.env.LOGNAME || '';
		if (!e2 && passwd) {
			String(passwd).split('\n').forEach(function (line) {
				var f = line.split(':');
				if (f.length < 4) return;
				if (!byUid && f[2] === String(uid)) byUid = f[0];
				if (mine && f[0] === mine && f[2] === String(uid)) byName = f[0];
			});
		}
		var who = byName || byUid || '?';
		var out = 'uid=' + uid + '(' + who + ') gid=' + gid + '(' + who +
			') groups=' + gid + '(' + who + ')\n';
		process.stdout.write(out, function () { process.exit(0); });
	});
});
