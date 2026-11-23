#!/usr/bin/env node
// install — copy files into place, creating directories as needed.
//
//   install [-D] [-m MODE] SOURCE DEST
'use strict';
var fs = require('fs');

var mkdirs = false, mode = 0o755, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-D') mkdirs = true;
	else if (a === '-m') mode = parseInt(argv[++i], 8) || 0o755;
	else if (a === '-d') { mkdirs = true; mode = -1; }
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: install [-D] [-m MODE] SOURCE DEST\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') { process.stderr.write('install: unknown option ' + a + '\n'); process.exit(1); }
	else files.push(a);
}
var src = files[0], dst = files[1];

if (mode === -1) {
	// install -d DIR...
	if (!files.length) process.exit(0);
	var ok = 0;
	files.forEach(function (d) { fs.mkdir(d, function () { ok++; if (ok === files.length) process.exit(0); }); });
} else if (files.length !== 2) {
	process.stderr.write('usage: install [-D] [-m MODE] SOURCE DEST\n');
	process.exit(1);
} else {

function makeDirs(p, cb) {
	var slash = p.lastIndexOf('/');
	if (slash <= 0) return cb();
	fs.mkdir(p.slice(0, slash), function () { cb(); });
}

function copy() {
	fs.readFile(src, 'utf8', function (err, text) {
		if (err) { process.stderr.write('install: ' + src + ': ' + (err.code || 'No such file or directory') + '\n'); process.exit(1); }
		fs.writeFile(dst, String(text), function (e2) {
			if (e2) { process.stderr.write('install: ' + dst + ': ' + (e2.code || 'I/O error') + '\n'); process.exit(1); }
			process.exit(0);
		});
	});
}

	if (mkdirs) makeDirs(dst, copy);
	else copy();
}
