#!/usr/bin/env node
// ls — long format, dotfiles, human sizes, multiple paths.
//
// The upstream version only printed bare names, so `ls -l` looked like
// plain `ls`.  This one stats every entry (cheap here: the filesystem
// is in memory) and walks paths one at a time.
'use strict';

var fs = require('fs');

var args = process.argv.slice(2);
var long = false, showAll = false, human = false, dirSelf = false;
var paths = [];

for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (a.length > 1 && a.charAt(0) === '-') {
		for (var j = 1; j < a.length; j++) {
			switch (a.charAt(j)) {
				case 'l': long = true; break;
				case 'a': showAll = true; break;
				case 'h': human = true; break;
				case 'd': dirSelf = true; break;
				case '1': case 'F': break;
				default:
					process.stderr.write('ls: invalid option "' + a + '"\n');
					process.exit(2);
			}
		}
	} else {
		paths.push(a);
	}
}
if (!paths.length) paths = ['.'];

var code = 0;

// errno -> text (the kernel returns plain negative errnos or ApiErrors)
function errtext(e) {
	var n = (typeof e === 'number') ? Math.abs(e) : (e && e.errno ? Math.abs(e.errno) : 0);
	switch (n) {
	case 2: return 'No such file or directory';
	case 13: return 'Permission denied';
	case 20: return 'Not a directory';
	case 40: return 'Too many levels of symbolic links';
	default: return 'cannot access';
	}
}

function isCharDev(st) {
	// the kernel reports character devices with S_IFCHR set
	return st && ((st.mode || 0) & 0o170000) === 0o020000;
}

function modeString(st) {
	var isDir = st.isDirectory && st.isDirectory();
	var isLink = st.isSymbolicLink && st.isSymbolicLink();
	var t = isDir ? 'd' : (isLink ? 'l' : (isCharDev(st) ? 'c' : '-'));
	var m = st.mode || 0;
	var bits = 'rwxrwxrwx';
	var out = '';
	for (var k = 0; k < 9; k++)
		out += (m & (1 << (8 - k))) ? bits.charAt(k) : '-';
	return t + out;
}

function sizeString(n) {
	if (!human) return String(n);
	if (n < 1024) return String(n);
	if (n < 1024 * 1024) return Math.round(n / 1024) + 'K';
	return Math.round(n / 1024 / 1024) + 'M';
}

function pad(s, n) { s = String(s); while (s.length < n) s = ' ' + s; return s; }

// uid -> name, from /etc/passwd.  Without it the long format would have to
// print raw numbers, which is what it did before the kernel kept owners.
var users = null;
function loadUsers(cb) {
	if (users) return cb();
	fs.readFile('/etc/passwd', 'utf-8', function (err, text) {
		users = {};
		if (!err && text) {
			String(text).split('\n').forEach(function (line) {
				var f = line.split(':');
				if (f.length > 3 && f[0]) users[f[2]] = f[0];
			});
		}
		cb();
	});
}

function nameOf(uid) {
	var n = users ? users[String(uid)] : null;
	return n || String(uid === undefined ? 0 : uid);
}

function emit(name, st, link) {
	if (!long) {
		process.stdout.write(name + '\n');
		return;
	}
	var when = st && st.mtime
		? new Date(st.mtime).toISOString().slice(0, 16).replace('T', ' ')
		: '                ';
	var sizeCol;
	if (isCharDev(st)) {
		// "major, minor" in the size column is what ls -l does for /dev
		var rdev = st.rdev || 0;
		var major = (rdev >> 8) & 0xfff;
		var minor = (rdev & 0xff) | ((rdev >> 12) & ~0xff);
		sizeCol = pad(major + ', ' + minor, 7);
	} else {
		sizeCol = pad(st ? sizeString(st.size) : '0', 7);
	}
	process.stdout.write(
		modeString(st || {}) + ' ' + pad(st && st.nlink ? st.nlink : 1, 2) + ' ' +
		pad(nameOf(st && st.uid), 8) + ' ' + pad(nameOf(st && st.gid), 8) + ' ' +
		sizeCol + ' ' + when + ' ' + name +
		(link !== null && link !== undefined ? ' -> ' + link : '') + '\n');
}

// Walk the path list in order; each step calls the next.
function finish() {
	process.stdout.write('', function () { process.exit(code); });
}

function walk(idx) {
	if (idx >= paths.length)
		return finish();

	var p = paths[idx];
	var multi = paths.length > 1;

	var onStat = function (err, st) {
		if (err) {
			process.stderr.write('ls: ' + p + ': ' + errtext(err) + '\n');
			code = 1;
			return walk(idx + 1);
		}
		if (!st.isDirectory() || dirSelf) {
			if (long && st.isSymbolicLink && st.isSymbolicLink()) {
				return fs.readlink(p, function (e5, target) {
					emit(p, st, e5 ? '' : target);
					walk(idx + 1);
				});
			}
			emit(p, st);
			return walk(idx + 1);
		}
		fs.readdir(p, function (e2, names) {
			if (e2) {
				process.stderr.write('ls: ' + p + ': ' + errtext(e2) + '\n');
				code = 1;
				return walk(idx + 1);
			}
			names = (names || []).filter(function (n) {
				return showAll || n.charAt(0) !== '.';
			}).sort();
			if (showAll)
				names = ['.', '..'].concat(names);

			if (multi) process.stdout.write(p + ':\n');

			var rows = [];
			var i = 0;
			(function nextEntry() {
				if (i >= names.length) {
					rows.forEach(function (r) { emit(r.name, r.st, r.link); });
					if (multi && idx + 1 < paths.length) process.stdout.write('\n');
					return walk(idx + 1);
				}
				var n = names[i++];
				if (n === '.') { rows.push({ name: n, st: st }); return nextEntry(); }
				if (n === '..') {
					var parent = p.replace(/\/[^\/]*$/, '') || '/';
					return fs.stat(parent, function (e4, s4) {
						rows.push({ name: n, st: e4 ? null : s4 });
						nextEntry();
					});
				}
				var full = (p === '/' ? '' : p) + '/' + n;
				// the long format shows a link as a link (and where it
				// points), which needs lstat: stat() would hide it
				if (long) {
					return fs.lstat(full, function (e3, s3) {
						if (e3 || !s3) {
							rows.push({ name: n, st: null });
							return nextEntry();
						}
						if (s3.isSymbolicLink && s3.isSymbolicLink()) {
							return fs.readlink(full, function (e5, target) {
								rows.push({ name: n, st: s3, link: e5 ? '' : target });
								nextEntry();
							});
						}
						rows.push({ name: n, st: s3 });
						nextEntry();
					});
				}
				fs.stat(full, function (e3, s3) {
					rows.push({ name: n, st: e3 ? null : s3 });
					nextEntry();
				});
			})();
		});
	};

	// the long format wants the entry itself (a link stays a link), the
	// short one only needs to know whether to descend
	if (long)
		fs.lstat(p, onStat);
	else
		fs.stat(p, onStat);
}

loadUsers(function () { walk(0); });
