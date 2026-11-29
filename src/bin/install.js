#!/usr/bin/env node
// install — copy files into place, creating directories as needed.
//
//   install [-D] [-m MODE] SOURCE DEST
//   install -d [-m MODE] DIR...
//
// The mode is applied for real (chmod after the copy), which is what
// makes `install -m 755 prog /usr/local/bin/` produce something runnable
// now that the kernel checks execute permission.  The copy is binary: the
// old version read everything as UTF-8 and mangled anything that was not
// text.
'use strict';
var fs = require('fs');

var mkdirs = false, dflag = false, mode = 0o755, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-D' || a === '--directory') mkdirs = true;
	else if (a === '-m' || a === '--mode') mode = parseInt(argv[++i], 8);
	else if (a === '-d') dflag = true;
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: install [-D] [-m MODE] SOURCE... DEST\n' +
			'       install -d [-m MODE] DIR...\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') {
		process.stderr.write('install: unknown option ' + a + '\n');
		process.exit(1);
	} else files.push(a);
}
if (isNaN(mode)) {
	process.stderr.write('install: invalid mode\n');
	process.exit(2);
}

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
	case 21: return 'Is a directory';
	case 28: return 'No space left on device';
	default: return 'I/O error';
	}
}

function fail(what, e) {
	process.stderr.write('install: ' + what + ': ' + errtext(e) + '\n');
	process.exit(1);
}

function basename(p) {
	var i = p.replace(/\/+$/, '').lastIndexOf('/');
	return i < 0 ? p : p.replace(/\/+$/, '').slice(i + 1);
}

if (dflag) {
	if (!files.length) process.exit(0);
	var ok = 0;
	files.forEach(function (d) {
		fs.mkdir(d, mode, function (e) {
			if (e && errno(e) !== 17) fail(d, e);
			fs.chmod(d, mode, function () {
				if (++ok === files.length) process.exit(0);
			});
		});
	});
} else if (files.length < 2) {
	process.stderr.write('usage: install [-D] [-m MODE] SOURCE... DEST\n');
	process.exit(1);
} else {
	var dest = files[files.length - 1];
	var sources = files.slice(0, files.length - 1);

	function makeDirs(p, cb) {
		// create every missing component, one level at a time
		var parts = p.split('/');
		var acc = p.charAt(0) === '/' ? '' : (process.cwd() || '/');
		var i = 0;
		(function step() {
			if (i >= parts.length - 1) return cb();
			var name = parts[i++];
			if (name === '' || name === '.') return step();
			acc = (acc === '/' ? '' : acc) + '/' + name;
			fs.mkdir(acc, 0o755, function (e) {
				if (e && errno(e) !== 17) return cb(e);
				step();
			});
		})();
	}

	function installOne(src, dst, cb) {
		fs.readFile(src, function (err, data) {
			if (err) return fail(src, err);
			fs.writeFile(dst, data, function (e2) {
				if (e2) return fail(dst, e2);
				fs.chmod(dst, mode, function () {
					cb();
				});
			});
		});
	}

	fs.stat(dest, function (oerr, st) {
		var intoDir = !oerr && st && st.isDirectory && st.isDirectory();
		if (!intoDir && sources.length > 1)
			return fail(dest + ': Not a directory', -20);
		var i = 0;
		(function next() {
			if (i >= sources.length) process.exit(0);
			var src = sources[i++];
			var dst = intoDir ? (dest === '/' ? '' : dest) + '/' + basename(src) : dest;
			var go = function () { installOne(src, dst, next); };
			if (mkdirs)
				makeDirs(dst, function (e) { if (e) fail(dst, e); go(); });
			else
				go();
		})();
	});
}
