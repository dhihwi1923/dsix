#!/usr/bin/env node
// head — print the first N lines of each input.
//
// Supports both `head -n N` and `head -N`, stops reading as soon as
// the limit is reached, and closes its inputs so that upstream
// writers see a broken pipe.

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

function usage() {
	process.stderr.write('usage: head [-n N] [FILE...]\n');
	process.exit(1);
}

var args = process.argv.slice(2);
var limit = 10;

// -n N, -NUM, -c N (bytes are approximated by the same reader)
while (args.length && args[0].charAt(0) === '-') {
	var a = args[0];
	if (a === '-n' || a === '-c') {
		if (args.length < 2) usage();
		limit = parseInt(args[1], 10);
		args = args.slice(2);
	} else if (/^-\d+$/.test(a)) {
		limit = parseInt(a.slice(1), 10);
		args = args.slice(1);
	} else if (a === '--') {
		args = args.slice(1);
		break;
	} else {
		usage();
	}
}
if (isNaN(limit) || limit < 0) usage();

var code = 0;
var printed = 0;
var stopped = false;
var pending = 0;
var finishing = false;

function finish() {
	finishing = true;
	if (pending === 0) process.exit(code);
}

function write(s) {
	pending++;
	process.stdout.write(s, function () {
		pending--;
		if (pending === 0 && finishing) process.exit(code);
	});
}

function stop() {
	if (stopped) return;
	stopped = true;
	finish();
}

function emit(chunk) {
	if (stopped) return;
	var text = String(chunk);
	var lines = text.split('\n');
	for (var i = 0; i < lines.length; i++) {
		if (printed >= limit) return stop();
		// the last element is either empty or a partial line
		if (i === lines.length - 1) {
			if (lines[i] !== '') write(lines[i]);
			else if (printed === 0) { /* nothing */ }
			return;
		}
		write(lines[i] + '\n');
		printed++;
	}
}

function openAll(paths, cb) {
	var inputs = [];
	var pending = paths.length;
	paths.forEach(function (path, i) {
		if (path === '-') {
			inputs[i] = process.stdin;
			if (--pending === 0) cb(inputs);
			return;
		}
		fs.open(path, 'r', function (err, fd) {
			if (err) {
				process.stderr.write('head: ' + path + ': ' + errtext(err) + '\n');
				code = 1;
				inputs[i] = null;
			} else {
				inputs[i] = fs.createReadStream(path, { fd: fd });
			}
			if (--pending === 0) cb(inputs);
		});
	});
}

function run(inputs) {
	if (!inputs.length) return stop();
	var cur = inputs.shift();
	if (!cur) return setTimeout(run, 0, inputs);
	cur.on('data', emit);
	cur.on('error', function (e) {
		if (errtext(e) !== 'Broken pipe') {
			process.stderr.write('head: ' + errtext(e) + '\n');
			code = 1;
		}
		setTimeout(run, 0, inputs);
	});
	cur.on('end', function () {
		setTimeout(run, 0, inputs);
	});
}

if (!args.length) args = ['-'];
openAll(args, run);
