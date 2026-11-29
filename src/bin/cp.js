#!/usr/bin/env node
// cp — copy files and directories, keeping the mode.
//
// The packaged version streamed bytes and never touched the mode, which
// was invisible while modes were cosmetic.  Now a copied program has to
// stay a program: `cp /usr/bin/ls /usr/local/bin/` must produce something
// you can run.  POSIX cp creates the destination with the source's mode
// masked by the umask; -p keeps it exactly.
//
//   cp [-rR] [-p] [-f] [-v] SRC... DEST
'use strict';
var fs = require('fs');

var recursive = false, preserve = false, force = false, verbose = false;
var noDeref = false;   // -P: copy a symlink as a symlink
var args = [];
var argv = process.argv.slice(2);

for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '--') { args = args.concat(argv.slice(i + 1)); break; }
	if (a.length > 1 && a.charAt(0) === '-') {
		if (a === '--recursive') { recursive = true; continue; }
		if (a === '--preserve') { preserve = true; continue; }
		for (var j = 1; j < a.length; j++) {
			switch (a.charAt(j)) {
			case 'r': case 'R': case 'a': recursive = true; break;
			case 'p': preserve = true; break;
			case 'f': force = true; break;
			case 'v': verbose = true; break;
			case 'P': case 'd': noDeref = true; break;
			default:
				process.stderr.write('cp: invalid option -- "' + a.charAt(j) + '"\n');
				process.exit(2);
			}
		}
		continue;
	}
	args.push(a);
}

if (args.length < 2) {
	process.stderr.write('usage: cp [-rR] [-p] [-f] [-v] SRC... DEST\n');
	process.exit(2);
}

var UMASK = 0o022;
var code = 0;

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
	default: return 'cannot copy';
	}
}

function fail(what, e) {
	process.stderr.write('cp: ' + what + ': ' + errtext(e) + '\n');
	code = 1;
}

function basename(p) {
	var i = p.replace(/\/+$/, '').lastIndexOf('/');
	return i < 0 ? p : p.replace(/\/+$/, '').slice(i + 1);
}

function join(dir, name) {
	return (dir === '/' ? '' : dir.replace(/\/+$/, '')) + '/' + name;
}

function note(src, dest) {
	if (verbose)
		process.stdout.write("'" + src + "' -> '" + dest + "'\n");
}

function applyMode(dest, mode, cb) {
	var want = preserve ? (mode & 0o7777) : ((mode & 0o7777) & ~UMASK);
	fs.chmod(dest, want, function () { cb(); });
}

function copyFile(src, dest, st, cb) {
	fs.readFile(src, function (e, data) {
		if (e) { fail(src, e); return cb(); }
		fs.writeFile(dest, data, function (e2) {
			if (e2) { fail(dest, e2); return cb(); }
			applyMode(dest, st.mode || 0o644, function () {
				note(src, dest);
				cb();
			});
		});
	});
}

function copyDir(src, dest, st, cb) {
	fs.mkdir(dest, (st.mode & 0o7777) || 0o755, function () {
		applyMode(dest, st.mode || 0o755, function () {
			fs.readdir(src, function (e, names) {
				if (e) { fail(src, e); return cb(); }
				names = (names || []).sort();
				var i = 0;
				(function next() {
					if (i >= names.length) return cb();
					var n = names[i++];
					copyOne(join(src, n), join(dest, n), next);
				})();
			});
		});
	});
}

function copyOne(src, dest, cb) {
	// like POSIX cp: follow symlinks unless -P/-d was given
	(noDeref ? fs.lstat : fs.stat)(src, function (e, st) {
		if (e) { fail(src, e); return cb(); }
		if (st.isSymbolicLink && st.isSymbolicLink()) {
			return fs.readlink(src, function (e2, target) {
				if (e2) { fail(src, e2); return cb(); }
				fs.unlink(dest, function () {
					fs.symlink(target, dest, function (e3) {
						if (e3) fail(dest, e3);
						else note(src, dest);
						cb();
					});
				});
			});
		}
		if (st.isDirectory && st.isDirectory()) {
			if (!recursive) {
				process.stderr.write('cp: omitting directory \'' + src + '\'\n');
				code = 1;
				return cb();
			}
			return copyDir(src, dest, st, cb);
		}
		copyFile(src, dest, st, cb);
	});
}

var dest = args[args.length - 1];
var sources = args.slice(0, args.length - 1);

fs.stat(dest, function (oerr, dst) {
	var intoDir = !oerr && dst && dst.isDirectory && dst.isDirectory();
	if (!intoDir && sources.length > 1) {
		process.stderr.write('cp: target \'' + dest + '\' is not a directory\n');
		process.exit(1);
	}
	var queue = sources.map(function (s) {
		return { src: s, dest: intoDir ? join(dest, basename(s)) : dest };
	});
	var i = 0;
	(function next() {
		if (i >= queue.length) {
			return process.stdout.write('', function () { process.exit(code); });
		}
		var job = queue[i++];
		if (force) {
			return fs.lstat(job.dest, function (e) {
				if (e) return copyOne(job.src, job.dest, next);
				fs.unlink(job.dest, function () { copyOne(job.src, job.dest, next); });
			});
		}
		copyOne(job.src, job.dest, next);
	})();
});
