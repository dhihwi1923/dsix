#!/usr/bin/env node
// mkdir — create directories.
//
//   mkdir [-p] [-m MODE] DIR...
//
// This replaces the packaged version, which looped forever on
// `mkdir -p EXISTING`: its parent walk kept appending "undefined/" to the
// path once it ran off the end of the component list.
//
// -m sets the mode exactly (no umask), which is what the standard tool
// does -- the kernel only applies the umask to the mkdir(2) call itself.
'use strict';
var fs = require('fs');

var args = process.argv.slice(2);
var parents = false, mode = null, explicitMode = false, verbose = false;
var dirs = [];

for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (a === '--') { dirs = dirs.concat(args.slice(i + 1)); break; }
	if (a === '-m' || a === '--mode') {
		explicitMode = true;
		mode = args[++i];
		continue;
	}
	if (a.length > 1 && a.charAt(0) === '-') {
		for (var j = 1; j < a.length; j++) {
			switch (a.charAt(j)) {
			case 'p': parents = true; break;
			case 'v': verbose = true; break;
			case 'm': explicitMode = true; mode = a.slice(j + 1) || args[++i]; j = a.length; break;
			default:
				process.stderr.write('mkdir: invalid option -- "' + a.charAt(j) + '"\n');
				process.stderr.write('usage: mkdir [-p] [-m MODE] DIR...\n');
				process.exit(2);
			}
		}
		continue;
	}
	dirs.push(a);
}

if (!dirs.length) {
	process.stderr.write('usage: mkdir [-p] [-m MODE] DIR...\n');
	process.exit(2);
}

if (explicitMode && !/^[0-7]{1,4}$/.test(String(mode))) {
	process.stderr.write('mkdir: invalid mode \'' + mode + '\' (use octal, e.g. 755)\n');
	process.exit(2);
}
var wantMode = explicitMode ? (parseInt(mode, 8) & 0o7777) : null;

function errno(e) {
	if (typeof e === 'number') return Math.abs(e);
	if (e && typeof e.errno === 'number') return Math.abs(e.errno);
	return 0;
}

function errtext(e) {
	switch (errno(e)) {
	case 2: return 'No such file or directory';
	case 13: return 'Permission denied';
	case 17: return 'File exists';
	case 20: return 'Not a directory';
	case 28: return 'No space left on device';
	default: return 'cannot create directory';
	}
}

var status = 0;

function chmodIf(path, cb) {
	if (wantMode === null)
		return cb();
	fs.chmod(path, wantMode, function () { cb(); });
}

function makeOne(path, cb) {
	fs.mkdir(path, wantMode === null ? 0o777 : wantMode, function (err) {
		if (err) {
			process.stderr.write('mkdir: cannot create directory \'' + path + '\': ' +
				errtext(err) + '\n');
			status = 1;
			return cb();
		}
		if (verbose)
			process.stdout.write('mkdir: created directory \'' + path + '\'\n');
		chmodIf(path, cb);
	});
}

// -p: walk the components, creating the missing ones.  Existing ones are
// left alone (EEXIST is not an error here), anything else is.
function makeParents(path, cb) {
	var cwd = process.cwd ? (process.cwd() || '/') : '/';
	var base = path.charAt(0) === '/' ? '' : (cwd === '/' ? '' : cwd.replace(/\/+$/, ''));
	var parts = path.split('/');
	var acc = base;
	var i = 0;
	(function step() {
		if (i >= parts.length)
			return cb();
		var name = parts[i++];
		if (name === '' || name === '.')
			return step();
		acc = acc + '/' + name;
		fs.mkdir(acc, wantMode === null ? 0o777 : wantMode, function (err) {
			if (err) {
				if (errno(err) === 17)          // EEXIST: already there
					return step();
				process.stderr.write('mkdir: cannot create directory \'' + acc + '\': ' +
					errtext(err) + '\n');
				status = 1;
				return cb();
			}
			if (verbose)
				process.stdout.write('mkdir: created directory \'' + acc + '\'\n');
			chmodIf(acc, step);
		});
	})();
}

var idx = 0;
(function next() {
	if (idx >= dirs.length) {
		return process.stdout.write('', function () { process.exit(status); });
	}
	var d = dirs[idx++];
	if (parents)
		makeParents(d, next);
	else
		makeOne(d, next);
})();
