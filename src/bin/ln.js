#!/usr/bin/env node
// ln — symbolic links.
//
//   ln -s TARGET LINKNAME
//   ln -s TARGET... DIRECTORY
//
// Symbolic links are real here: the kernel stores the target, follows it
// on every path lookup (including `cd` into a link to a directory), shows
// it as `l` in ls -l, and `readlink` prints it back.  The target is stored
// verbatim, so a link may dangle.
//
// Hard links are not offered: two directory entries for one inode is not
// something the backing store can express.  Saying so is better than
// silently making a copy that would then diverge.
'use strict';
var fs = require('fs');

var args = process.argv.slice(2);
var symbolic = false, force = false, verbose = false, noDeref = false;
var rest = [];

for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (a === '--') { rest = rest.concat(args.slice(i + 1)); break; }
	if (a.length > 1 && a.charAt(0) === '-') {
		if (a === '--symbolic') { symbolic = true; continue; }
		if (a === '--force') { force = true; continue; }
		if (a === '--verbose') { verbose = true; continue; }
		for (var j = 1; j < a.length; j++) {
			switch (a.charAt(j)) {
			case 's': symbolic = true; break;
			case 'f': force = true; break;
			case 'v': verbose = true; break;
			case 'n': noDeref = true; break;   // accepted, always our default
			default:
				process.stderr.write('ln: invalid option -- "' + a.charAt(j) + '"\n');
				process.exit(2);
			}
		}
		continue;
	}
	rest.push(a);
}

if (!symbolic) {
	process.stderr.write('ln: hard links are not supported by this filesystem ' +
		'(two names for one inode); use -s for a symbolic link\n');
	process.exit(2);
}
if (rest.length < 2) {
	process.stderr.write('usage: ln -s [-f] [-v] TARGET... LINK\n');
	process.exit(2);
}

var targets = rest.slice(0, rest.length - 1);
var dest = rest[rest.length - 1];
var status = 0;

function basename(p) {
	var i = p.replace(/\/+$/, '').lastIndexOf('/');
	return i < 0 ? p : p.slice(i + 1);
}

fs.stat(dest, function (err, st) {
	var intoDir = !err && st && st.isDirectory && st.isDirectory();
	var queue = [];
	targets.forEach(function (t) {
		if (intoDir)
			queue.push({ target: t, link: (dest === '/' ? '' : dest) + '/' + basename(t) });
		else if (targets.length === 1)
			queue.push({ target: t, link: dest });
	});
	if (!queue.length && !intoDir && targets.length > 1) {
		process.stderr.write('ln: target \'' + dest + '\' is not a directory\n');
		process.exit(1);
	}

	var idx = 0;
	(function next() {
		if (idx >= queue.length) {
			return process.stdout.write('', function () { process.exit(status); });
		}
		var job = queue[idx++];
		var mk = function () {
			fs.symlink(job.target, job.link, function (serr) {
				if (serr) {
					var code = (typeof serr === 'number') ? Math.abs(serr)
						: (serr.code || (serr.errno ? Math.abs(serr.errno) : 0));
					var why = (code === 17 || code === 'EEXIST') ? 'File exists'
						: (code === 13 || code === 'EACCES') ? 'Permission denied'
						: (code === 2 || code === 'ENOENT') ? 'No such file or directory'
						: 'cannot create symbolic link';
					process.stderr.write('ln: failed to create symbolic link \'' +
						job.link + '\': ' + why + '\n');
					status = 1;
				} else if (verbose) {
					process.stdout.write('\'' + job.link + '\' -> \'' + job.target + '\'\n');
				}
				next();
			});
		};
		if (!force)
			return mk();
		// -f: remove whatever is there first (not a directory though)
		fs.lstat(job.link, function (lerr, lst) {
			if (lerr || !lst)
				return mk();
			if (lst.isDirectory && lst.isDirectory()) {
				process.stderr.write('ln: cannot overwrite directory \'' + job.link + '\'\n');
				status = 1;
				return next();
			}
			fs.unlink(job.link, function () { mk(); });
		});
	})();
});
