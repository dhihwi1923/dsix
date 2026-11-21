#!/usr/bin/env node
'use strict';
var fs = require('fs');
var args = process.argv.slice(2);
if (!args.length) { process.stderr.write('usage: which cmd...\n'); process.exit(1); }
var dirs = (process.env.PATH || '/usr/bin').split(':');
var left = args.length, code = 0;
args.forEach(function (cmd) {
	var i = 0;
	(function next() {
		if (i >= dirs.length) { code = 1; if (--left === 0) process.exit(code); return; }
		var p = dirs[i++] + '/' + cmd;
		fs.stat(p, function (err) {
			if (!err) {
				process.stdout.write(p + '\n');
				if (--left === 0) process.exit(code);
				return;
			}
			next();
		});
	})();
});
