#!/usr/bin/env node
// chmod — change file modes.
//
// The modes are real: the kernel stores them (see src/kernel/fsmeta.ts) and
// every later open(2)/execve(2) is checked against them, so `chmod 600
// secret` actually keeps other accounts out and `chmod -x prog` actually
// stops it from running.
//
//   chmod [-R] [-v] MODE FILE...
//
// MODE is either octal (755, 0644) or symbolic clauses (u+x, go-w, a=r,
// u+rw,g+r).  'X' sets the execute bit only on directories and on files
// that already have one, the way the standard tool does.
'use strict';
var fs = require('fs');

var args = process.argv.slice(2);
var recursive = false, verbose = false, modeSpec = null, files = [];

for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (a === '--') { files = files.concat(args.slice(i + 1)); break; }
	if (a.length > 1 && a.charAt(0) === '-') {
		if (a === '--recursive') { recursive = true; continue; }
		if (a === '--verbose') { verbose = true; continue; }
		for (var j = 1; j < a.length; j++) {
			if (a.charAt(j) === 'R') recursive = true;
			else if (a.charAt(j) === 'v') verbose = true;
			else {
				process.stderr.write('chmod: invalid option -- "' + a.charAt(j) + '"\n');
				process.exit(2);
			}
		}
		continue;
	}
	if (modeSpec === null) { modeSpec = a; continue; }
	files.push(a);
}

if (modeSpec === null || !files.length) {
	process.stderr.write('usage: chmod [-R] [-v] MODE FILE...\n');
	process.exit(2);
}

function errno(e) {
	if (typeof e === 'number') return Math.abs(e);
	if (e && typeof e.errno === 'number') return Math.abs(e.errno);
	return 0;
}

// ------------------------------------------------------------- mode syntax
var octal = /^[0-7]{1,4}$/.test(modeSpec);

function parseClauses(spec) {
	var out = [];
	var parts = spec.split(',');
	for (var i = 0; i < parts.length; i++) {
		var m = /^([ugoa]*)([+\-=])([rwxXst]*)$/.exec(parts[i]);
		if (!m)
			return null;
		out.push({ who: m[1] || 'a', op: m[2], perms: m[3] });
	}
	return out;
}

var clauses = octal ? null : parseClauses(modeSpec);
if (!octal && !clauses) {
	process.stderr.write('chmod: invalid mode: ' + modeSpec + '\n');
	process.exit(2);
}

function applyMode(mode, isDir) {
	if (octal)
		return parseInt(modeSpec, 8) & 0o7777;
	for (var i = 0; i < clauses.length; i++) {
		var c = clauses[i];
		var bits = 0;
		for (var k = 0; k < c.perms.length; k++) {
			switch (c.perms.charAt(k)) {
			case 'r': bits |= 4; break;
			case 'w': bits |= 2; break;
			case 'x': bits |= 1; break;
			// capital X: only where it would make sense
			case 'X': if (isDir || (mode & 0o111)) bits |= 1; break;
			// setuid/setgid/sticky are accepted and ignored: there is no
			// privilege to drop to on this system
			case 's': case 't': break;
			}
		}
		var mask = 0, pos = 0;
		var who = c.who;
		if (who.indexOf('a') >= 0) who = 'ugo';
		if (who.indexOf('u') >= 0) { mask |= bits << 6; pos |= 0o700; }
		if (who.indexOf('g') >= 0) { mask |= bits << 3; pos |= 0o070; }
		if (who.indexOf('o') >= 0) { mask |= bits; pos |= 0o007; }
		if (c.op === '+') mode |= mask;
		else if (c.op === '-') mode &= ~mask;
		else mode = (mode & ~pos) | mask;   // '=' replaces the whole class
	}
	return mode & 0o7777;
}

// --------------------------------------------------------------- traversal
var status = 0;

function describe(mode) {
	var s = (mode & 0o7777).toString(8);
	while (s.length < 3) s = '0' + s;
	return '0' + s;
}

function visit(path, cb) {
	fs.stat(path, function (err, st) {
		if (err) {
			process.stderr.write('chmod: cannot access \'' + path + '\': ' +
				(errno(err) === 2 ? 'No such file or directory' : 'Permission denied') + '\n');
			status = 1;
			return cb();
		}
		var isDir = !!(st.isDirectory && st.isDirectory());
		var old = (st.mode || 0) & 0o7777;
		var next = applyMode(old, isDir);
		fs.chmod(path, next, function (cerr) {
			if (cerr) {
				process.stderr.write('chmod: changing permissions of \'' + path +
					'\': Operation not permitted\n');
				status = 1;
			} else if (verbose) {
				process.stdout.write('mode of \'' + path + '\' changed from ' +
					describe(old) + ' to ' + describe(next) + '\n');
			}
			if (!recursive || !isDir)
				return cb();
			fs.readdir(path, function (rerr, names) {
				if (rerr || !names)
					return cb();
				var i = 0;
				(function next() {
					if (i >= names.length)
						return cb();
					var n = names[i++];
					visit((path === '/' ? '' : path) + '/' + n, next);
				})();
			});
		});
	});
}

var idx = 0;
(function next() {
	if (idx >= files.length) {
		return process.stdout.write('', function () { process.exit(status); });
	}
	visit(files[idx++], next);
})();
