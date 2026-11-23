#!/usr/bin/env node
// unlink — remove a single file (like unlink(2)).
'use strict';
var fs = require('fs');
var files = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
if (files.length !== 1) {
	process.stderr.write('usage: unlink FILE\n');
	process.exit(1);
}
fs.unlink(files[0], function (err) {
	if (err) {
		process.stderr.write('unlink: ' + files[0] + ': ' + (err.code || 'No such file or directory') + '\n');
		process.exit(1);
	}
	process.exit(0);
});
