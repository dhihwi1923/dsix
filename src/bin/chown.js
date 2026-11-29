#!/usr/bin/env node
// chown — change a file's owner and group.
//
// Only root may give a file away (POSIX: the owner can change the *group*
// to one of their groups; this system has one group per account, so root
// is the honest rule).  -1 means "leave this one alone", like chown(2).
//
//   chown [-R] [-v] OWNER[:GROUP] FILE...
//
// OWNER and GROUP may be names from /etc/passwd or numbers.
'use strict';
var fs = require('fs');

var args = process.argv.slice(2);
var recursive = false, verbose = false, spec = null, files = [];

for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (a === '--') { files = files.concat(args.slice(i + 1)); break; }
	if (a === '--recursive') { recursive = true; continue; }
	if (a.length > 1 && a.charAt(0) === '-') {
		for (var j = 1; j < a.length; j++) {
			if (a.charAt(j) === 'R') recursive = true;
			else if (a.charAt(j) === 'v') verbose = true;
			else {
				process.stderr.write('chown: invalid option -- "' + a.charAt(j) + '"\n');
				process.exit(2);
			}
		}
		continue;
	}
	if (spec === null) { spec = a; continue; }
	files.push(a);
}
if (spec === null || !files.length) {
	process.stderr.write('usage: chown [-R] [-v] OWNER[:GROUP] FILE...\n');
	process.exit(2);
}

var wantUid = -1, wantGid = -1;
var ownerPart = spec, groupPart = null;
var colon = spec.indexOf(':');
if (colon >= 0) { ownerPart = spec.slice(0, colon); groupPart = spec.slice(colon + 1); }

function errno(e) {
	if (typeof e === 'number') return Math.abs(e);
	if (e && typeof e.errno === 'number') return Math.abs(e.errno);
	return 0;
}

var status = 0;

// names -> ids; a bare number is taken as an id
function lookup(name, cb) {
	if (name === '' || name === '-1') return cb(-1);
	if (/^\d+$/.test(name)) return cb(parseInt(name, 10));
	fs.readFile('/etc/passwd', 'utf-8', function (e, text) {
		if (e || !text) return cb(null);
		var lines = String(text).split('\n');
		for (var i = 0; i < lines.length; i++) {
			var f = lines[i].split(':');
			if (f.length > 3 && f[0] === name)
				return cb(parseInt(f[2], 10));
		}
		cb(null);
	});
}

function visit(path, cb) {
	fs.stat(path, function (err, st) {
		if (err) {
			process.stderr.write('chown: cannot access \'' + path + '\': ' +
				(errno(err) === 2 ? 'No such file or directory' : 'Permission denied') + '\n');
			status = 1;
			return cb();
		}
		fs.chown(path, wantUid, wantGid, function (cerr) {
			if (cerr) {
				process.stderr.write('chown: changing ownership of \'' + path +
					'\': Operation not permitted\n');
				status = 1;
			} else if (verbose) {
				process.stdout.write('\'' + path + '\' now belongs to ' +
					(wantUid < 0 ? '?' : wantUid) + ':' + (wantGid < 0 ? '?' : wantGid) + '\n');
			}
			if (!recursive || !(st.isDirectory && st.isDirectory()))
				return cb();
			fs.readdir(path, function (rerr, names) {
				if (rerr || !names) return cb();
				var i = 0;
				(function next() {
					if (i >= names.length) return cb();
					visit((path === '/' ? '' : path) + '/' + names[i++], next);
				})();
			});
		});
	});
}

lookup(ownerPart, function (uid) {
	if (uid === null) {
		process.stderr.write('chown: invalid user: \'' + ownerPart + '\'\n');
		process.exit(2);
	}
	wantUid = uid;
	lookup(groupPart === null ? '' : groupPart, function (gid) {
		if (gid === null) {
			process.stderr.write('chown: invalid group: \'' + groupPart + '\'\n');
			process.exit(2);
		}
		wantGid = gid;
		var idx = 0;
		(function next() {
			if (idx >= files.length) {
				return process.stdout.write('', function () { process.exit(status); });
			}
			visit(files[idx++], next);
		})();
	});
});
