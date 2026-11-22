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

function emit(name, st) {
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
		'browsix browsix ' + sizeCol + ' ' + when + ' ' + name + '\n');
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

	fs.stat(p, function (err, st) {
		if (err) {
			process.stderr.write('ls: ' + p + ': No such file or directory\n');
			code = 1;
			return walk(idx + 1);
		}
		if (!st.isDirectory() || dirSelf) {
			emit(p, st);
			return walk(idx + 1);
		}
		fs.readdir(p, function (e2, names) {
			if (e2) {
				process.stderr.write('ls: ' + p + ': cannot open directory\n');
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
					rows.forEach(function (r) { emit(r.name, r.st); });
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
				fs.stat(full, function (e3, s3) {
					rows.push({ name: n, st: e3 ? null : s3 });
					nextEntry();
				});
			})();
		});
	});
}

walk(0);
