#!/usr/bin/env node
// unix2dos — convert LF to CRLF.
'use strict';
var fs = require('fs');
var files = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
if (!files.length) {
	process.stderr.write('usage: unix2dos FILE...\n');
	process.exit(1);
}
var status = 0;
var queue = files.slice();
(function next() {
	var f = queue.shift();
	if (!f) return process.exit(status);
	fs.readFile(f, 'utf8', function (err, text) {
		if (err) { process.stderr.write('unix2dos: ' + f + ': ' + (err.code || 'No such file or directory') + '\n'); status = 1; return next(); }
		var out = String(text).replace(/\r?\n/g, '\r\n');
		fs.writeFile(f, out, function () { next(); });
	});
})();
