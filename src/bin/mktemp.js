#!/usr/bin/env node
// mktemp — make a temporary file or directory and print its name.
//
//   mktemp [-d] [-p DIR] [-q] [TEMPLATE]
'use strict';
var fs = require('fs');

var dir = false, baseDir = '/tmp', quiet = false, template = null;
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-d') dir = true;
	else if (a === '-q') quiet = true;
	else if (a === '-p') baseDir = argv[++i];
	else if (a === '-t') baseDir = '/tmp';
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: mktemp [-d] [-p DIR] [TEMPLATE]\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') {
		process.stderr.write('mktemp: unknown option ' + a + '\n');
		process.exit(1);
	} else template = a;
}

if (!template) template = dir ? 'tmp.XXXXXX' : 'tmp.XXXXXX';
var slash = template.lastIndexOf('/');
var prefix = template;
if (slash >= 0) {
	baseDir = template.slice(0, slash) || '/';
	prefix = template.slice(slash + 1);
}
if (prefix.indexOf('XXXXXX') < 0) prefix += '.XXXXXX';

function randomName() {
	var chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
	var out = '';
	for (var i = 0; i < 6; i++)
		out += chars[Math.floor(Math.random() * chars.length)];
	return prefix.replace('XXXXXX', out);
}

var attempts = 0;
(function tryCreate() {
	if (attempts++ > 50) {
		process.stderr.write('mktemp: failed to create ' + (dir ? 'directory' : 'file') + '\n');
		process.exit(1);
	}
	var name = (baseDir === '/' ? '' : baseDir) + '/' + randomName();
	var done = function (err) {
		if (err) return tryCreate();
		process.stdout.write(name + '\n', function () { process.exit(0); });
	};
	if (dir) fs.mkdir(name, 0o755, done);
	else fs.open(name, 'wx', function (e, fd) {
		if (e) return done(e);
		fs.close(fd, function () { done(null); });
	});
})();
