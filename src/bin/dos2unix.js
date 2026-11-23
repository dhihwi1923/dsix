#!/usr/bin/env node
// dos2unix — strip CR from text files (unix2dos with -u? no: see unix2dos).
'use strict';
var fs = require('fs');

var toDos = process.argv[0] === 'unix2dos' || /unix2dos$/.test(process.argv[1] || '');
var files = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
if (!files.length) {
	process.stderr.write('usage: dos2unix FILE...\n');
	process.exit(1);
}
var status = 0;
var queue = files.slice();
(function next() {
	var f = queue.shift();
	if (!f) return process.exit(status);
	fs.readFile(f, 'utf8', function (err, text) {
		if (err) { process.stderr.write('dos2unix: ' + f + ': ' + (err.code || 'No such file or directory') + '\n'); status = 1; return next(); }
		var out = toDos
			? String(text).replace(/\r?\n/g, '\r\n')
			: String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
		if (out === text) return next();
		fs.writeFile(f, out, function () { next(); });
	});
})();
