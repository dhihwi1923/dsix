#!/usr/bin/env node
// which — print the full path of each command.
'use strict';
var fs = require('fs');

var args = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
if (!args.length) {
	process.stderr.write('usage: which COMMAND...\n');
	process.exit(1);
}
var path = process.env.PATH || '/usr/local/bin:/usr/bin:/bin';
var dirs = path.split(':').filter(Boolean);

// browser-node's *Sync fs entry points throw, so everything here is async
var status = 0;
var queue = args.slice();

(function next() {
	var name = queue.shift();
	if (!name) return process.exit(status);
	var candidates = [];
	if (name.indexOf('/') >= 0) candidates = [name];
	else dirs.forEach(function (d) { candidates.push(d.replace(/\/$/, '') + '/' + name); });

	(function tryOne(i) {
		if (i >= candidates.length) {
			process.stderr.write('which: no ' + name + ' in PATH\n');
			status = 1;
			return next();
		}
		fs.stat(candidates[i], function (err, st) {
			if (!err && st && st.isFile()) {
				process.stdout.write(candidates[i] + '\n');
				return next();
			}
			tryOne(i + 1);
		});
	})(0);
})();
