#!/usr/bin/env node
// readlink — print the target of a symbolic link.
//
//   readlink FILE...        print the stored target (no resolution)
//   readlink -f FILE...     resolve every link and print the canonical path
//   readlink -e FILE...     same, but the whole path must exist
//   readlink -m FILE...     same, but nothing need exist
'use strict';
var fs = require('fs');

var mode = null, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-f') mode = 'f';
	else if (a === '-e') mode = 'e';
	else if (a === '-m') mode = 'm';
	else if (a === '-n' || a === '--no-newline') { /* single-target only: ignored */ }
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: readlink [-f|-e|-m] FILE...\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') {
		process.stderr.write('readlink: unknown option ' + a + '\n');
		process.exit(1);
	} else files.push(a);
}
if (!files.length) {
	process.stderr.write('usage: readlink [-f|-e|-m] FILE...\n');
	process.exit(1);
}

function errno(e) {
	if (typeof e === 'number') return Math.abs(e);
	if (e && typeof e.errno === 'number') return Math.abs(e.errno);
	return 0;
}

/**
 * Resolve `input` through symbolic links the way the kernel does: walk the
 * components, splice in each link's target (from the link's own directory),
 * and cap the number of links at 40.  `where` is 'e' (everything must
 * exist), 'f' (all but the last) or 'm' (nothing need exist).
 */
function resolveLinks(input, where, cb) {
	var abs = input.charAt(0) === '/' ? input : ((process.cwd() || '/') + '/' + input);
	var parts = abs.split('/').filter(function (s) { return s !== '' && s !== '.'; });
	var out = [];
	var hops = 0;

	function step() {
		if (!parts.length)
			return cb(null, '/' + out.join('/'));
		var c = parts.shift();
		if (c === '..') { out.pop(); return step(); }
		var cand = '/' + out.concat([c]).join('/');
		fs.readlink(cand, function (err, target) {
			if (err) {
				var n = errno(err);
				if (n === 22) {          // EINVAL: a real file, not a link
					out.push(c);
					return step();
				}
				// ENOENT (or an unreadable directory): is that fatal?
				if (where === 'm' || (where === 'f' && !parts.length)) {
					out.push(c);
					return step();
				}
				return cb({ errno: n || 2 });
			}
			if (++hops > 40)
				return cb({ errno: 40 });
			var rest = parts;
			var tparts = String(target).split('/').filter(function (s) { return s !== '' && s !== '.'; });
			if (target.charAt(0) === '/')
				out = [];
			parts = tparts.concat(rest);
			return step();
		});
	}
	step();
}

var status = 0, queue = files.slice();

(function next() {
	var f = queue.shift();
	if (!f) {
		return process.stdout.write('', function () { process.exit(status); });
	}
	var emit = function (text) {
		process.stdout.write(String(text) + '\n');
		next();
	};
	if (!mode) {
		fs.readlink(f, function (err, target) {
			if (err) {
				process.stderr.write('readlink: ' + f + ': ' +
					(errno(err) === 22 ? 'Invalid argument' : 'No such file or directory') + '\n');
				status = 1;
				return next();
			}
			emit(target);
		});
		return;
	}
	resolveLinks(f, mode, function (err, path) {
		if (err) {
			var n = errno(err);
			process.stderr.write('readlink: ' + f + ': ' +
				(n === 40 ? 'Too many levels of symbolic links' : 'No such file or directory') + '\n');
			status = 1;
			return next();
		}
		emit(path);
	});
})();
