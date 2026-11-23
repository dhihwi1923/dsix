#!/usr/bin/env node
// groups — print the groups a user belongs to.
'use strict';
var fs = require('fs');

var user = process.argv[2] || null;
fs.readFile('/proc/self/status', 'utf-8', function (err, status) {
	var uid = 0, gid = 0;
	if (!err) {
		var mu = /Uid:\s+(\d+)/.exec(String(status));
		var mg = /Gid:\s+(\d+)/.exec(String(status));
		if (mu) uid = parseInt(mu[1], 10);
		if (mg) gid = parseInt(mg[1], 10);
	}
	fs.readFile('/etc/passwd', 'utf-8', function (e2, passwd) {
		var name = String(uid), home = '';
		if (!e2) {
			String(passwd).split('\n').forEach(function (line) {
				var f = line.split(':');
				if (f.length < 6) return;
				if (user ? f[0] === user : parseInt(f[2], 10) === uid) { name = f[0]; home = f[5]; }
			});
		}
		fs.readFile('/etc/group', 'utf-8', function (e3, group) {
			var groups = [];
			if (!e3) {
				String(group).split('\n').forEach(function (line) {
					var f = line.split(':');
					if (f.length < 4) return;
					var members = f[3].split(',');
					if (members.indexOf(name) >= 0 || parseInt(f[2], 10) === gid) groups.push(f[0]);
				});
			}
			if (!groups.length) groups.push(String(gid));
			process.stdout.write(name + ' : ' + groups.join(' ') + '\n', function () { process.exit(0); });
		});
	});
});
