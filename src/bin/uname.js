#!/usr/bin/env node
// uname — the system identity, in the Linux order.
//
// The values come from /etc/browsix-release, which the build generates
// from git (short commit + commit timestamp), so `uname -r` shows the
// exact revision the page was built from.
'use strict';
var fs = require('fs');

var args = process.argv.slice(2);
var want = {};
var order = ['s', 'n', 'r', 'v', 'm', 'o'];

args.forEach(function (a) {
	if (a === '--help') {
		process.stdout.write('usage: uname [-snrvmoa]\n');
		process.exit(0);
	}
	if (a.charAt(0) !== '-') {
		process.stderr.write('uname: extra operand "' + a + '"\n');
		process.exit(1);
	}
	for (var i = 1; i < a.length; i++) {
		var c = a[i];
		if (c === 'a') order.forEach(function (k) { want[k] = true; });
		else if (order.indexOf(c) >= 0) want[c] = true;
		else {
			process.stderr.write("uname: invalid option -- '" + c + "'\n");
			process.exit(1);
		}
	}
});

// POSIX: no option means -s
if (!Object.keys(want).length) want.s = true;

function readRelease(cb) {
	fs.readFile('/etc/browsix-release', 'utf-8', function (err, text) {
		var info = {};
		if (!err && text) {
			String(text).split('\n').forEach(function (line) {
				var eq = line.indexOf('=');
				if (eq > 0) info[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
			});
		}
		cb(info);
	});
}

readRelease(function (info) {
	var host = info.NODENAME || 'browsix';
	var fields = {
		s: info.SYSNAME || 'Browsix',
		n: host,
		r: info.RELEASE || '0.9.2-rb-unknown',
		v: info.VERSION || 'unknown',
		m: info.MACHINE || 'wasm/js',
		o: info.OS || 'Browsix-Reborn',
	};
	var out = order.filter(function (k) { return want[k]; })
		.map(function (k) { return fields[k]; }).join(' ');
	process.stdout.write(out + '\n', function () { process.exit(0); });
});
