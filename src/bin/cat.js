#!/usr/bin/env node
// cat — concatenate files to standard output.
//
// This replaces the copy shipped with browsix@0.9.2, which loses data:
// its `readable` handler calls read() exactly once per event, so a
// piped file stops at a 64 KiB boundary.  We use flowing mode, which
// keeps delivering until `end`.

'use strict';

var fs = require('fs');

var ERRORS = {
	2: 'No such file or directory',
	9: 'Bad file descriptor',
	13: 'Permission denied',
	17: 'File exists',
	20: 'Not a directory',
	21: 'Is a directory',
	28: 'No space left on device',
	32: 'Broken pipe',
	40: 'Too many levels of symbolic links',
};

var CODES = {
	ENOENT: 2, EACCES: 13, EPERM: 13, EISDIR: 21, ENOTDIR: 20,
	EEXIST: 17, ENOSPC: 28, EPIPE: 32, EBADF: 9, ELNR: 40,
	ELOOP: 40,
};

function errtext(e) {
	if (e && e.code && CODES[e.code]) return ERRORS[CODES[e.code]];
	if (e && e.message && e.message !== 'FS error') return e.message;
	var n = (typeof e === 'number') ? -e : (e && e.errno ? -e.errno : 0);
	return ERRORS[n] || 'I/O error';
}

var args = process.argv.slice(2);
if (args[0] === '-u') args = args.slice(1);
var code = 0;

// Number of writes the kernel has not acknowledged yet.  Exiting with
// writes outstanding loses data: the worker is torn down and anything
// still queued in the pipe is dropped, so the reader sees a short file.
var pending = 0;
var finishing = false;

function write(chunk) {
	pending++;
	process.stdout.write(chunk, function () {
		pending--;
		if (pending === 0 && finishing) process.exit(code);
	});
}

function finish() {
	finishing = true;
	if (pending === 0) process.exit(code);
}

function fail(msg) {
	process.stderr.write('cat: ' + msg + '\n');
}

// Stream each input in turn; a missing file is reported but does not
// stop the remaining ones (POSIX behaviour).
//
// The listeners are attached synchronously: a tiny file can reach
// 'end' before a deferred attach runs, and the data would be dropped
// (that is exactly what happened to /proc/tty/*, which are 2-7 bytes).
function concat(inputs) {
	var i = 0;

	function next() {
		while (i < inputs.length && !inputs[i])
			i++;
		if (i >= inputs.length)
			return finish();

		var cur = inputs[i++];
		cur.on('data', function (chunk) {
			write(chunk);
		});
		cur.on('error', function (e) {
			// a closed pipe downstream is not an error worth printing
			if (errtext(e) !== 'Broken pipe') {
				fail(errtext(e));
				code = 1;
			}
			setTimeout(next, 0);
		});
		cur.on('end', function () {
			setTimeout(next, 0);
		});
	}

	next();
}

if (!args.length || (args.length === 1 && args[0] === '-')) {
	concat([process.stdin]);
} else {
	var files = [];
	var pending = args.length;
	args.forEach(function (path, i) {
		if (path === '-') {
			files[i] = process.stdin;
			if (--pending === 0) concat(files);
			return;
		}
		fs.stat(path, function (err, st) {
			if (err) {
				fail(path + ': ' + errtext(err));
				code = 1;
				files[i] = null;
			} else if (st.isDirectory()) {
				fail(path + ': Is a directory');
				code = 1;
				files[i] = null;
			} else {
				files[i] = fs.createReadStream(path);
			}
			if (--pending === 0) concat(files);
		});
	});
}
