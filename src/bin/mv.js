#!/usr/bin/env node
// mv — rename, or copy+delete when the runtime has no rename(2).
//
// browser-node's fs binding never implemented rename, so `fs.rename`
// throws "binding.rename is not a function".  Fall back to a copy and
// unlink, which is indistinguishable for our filesystem.
'use strict';

var fs = require('fs');

var args = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
if (args.length < 2) {
	process.stderr.write('usage: mv SOURCE... DEST\n');
	process.exit(1);
}

var dest = args.pop();
var sources = args;
var code = 0;
var remaining = sources.length;

function errtext(err) {
	return err && err.code === 'ENOENT' ? 'No such file or directory' : 'cannot move';
}

function copyFile(src, dst, cb) {
	fs.readFile(src, function (err, data) {
		if (err) return cb(err);
		fs.writeFile(dst, data, function (e2) {
			if (e2) return cb(e2);
			fs.unlink(src, function (e3) { cb(e3); });
		});
	});
}

function copyTree(src, dst, cb) {
	fs.stat(src, function (err, st) {
		if (err) return cb(err);
		if (!st.isDirectory())
			return copyFile(src, dst, cb);
		fs.mkdir(dst, function (e1) {
			if (e1 && e1.code !== 'EEXIST') return cb(e1);
			fs.readdir(src, function (e2, names) {
				if (e2) return cb(e2);
				var i = 0;
				(function next() {
					if (i >= names.length) {
						return fs.rmdir(src, function (e3) { cb(e3); });
					}
					copyTree((src === '/' ? '' : src) + '/' + names[i++],
						(dst === '/' ? '' : dst) + '/' + names[i - 1], function (e4) {
						if (e4) return cb(e4);
						next();
					});
				})();
			});
		});
	});
}

function moveOne(src, dst) {
	// fs.rename() exists as a wrapper but its binding does not, so it
	// throws "binding.rename is not a function".  Copy + unlink is
	// equivalent for an in-memory filesystem.
	copyTree(src, dst, function (e2) {
		if (e2) {
			process.stderr.write('mv: ' + src + ' -> ' + dst + ': ' + errtext(e2) + '\n');
			code = 1;
		}
		done();
	});
}

function done() {
	if (--remaining === 0)
		process.exit(code);
}

if (sources.length > 1) {
	fs.stat(dest, function (err, st) {
		if (err || !st.isDirectory()) {
			process.stderr.write('mv: target "' + dest + '" is not a directory\n');
			process.exit(1);
		}
		sources.forEach(function (s) {
			var base = s.split('/').filter(function (x) { return x; }).pop() || s;
			moveOne(s, (dest === '/' ? '' : dest) + '/' + base);
		});
	});
} else {
	moveOne(sources[0], dest);
}
