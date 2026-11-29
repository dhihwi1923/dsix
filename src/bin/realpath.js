#!/usr/bin/env node
// realpath — canonicalise a path, following symbolic links.
//
//   realpath PATH...        everything must exist (like -e)
//   realpath -e PATH...     same
//   realpath -f / -m PATH   allow missing components
//   realpath -s PATH...     lexical only (do not touch links)
'use strict';
var fs = require('fs');

var mode = 'e', lexical = false, files = [];
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-e') mode = 'e';
	else if (a === '-f' || a === '--canonicalize-existing') mode = 'f';
	else if (a === '-m' || a === '--canonicalize-missing') mode = 'm';
	else if (a === '-s' || a === '--strip' || a === '--no-symlinks') lexical = true;
	else if (a === '-q' || a === '-z') { /* accepted, no-op */ }
	else if (a === '--help' || a === '-h') {
		process.stdout.write('usage: realpath [-e|-f|-m|-s] PATH...\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') {
		process.stderr.write('realpath: unknown option ' + a + '\n');
		process.exit(1);
	} else files.push(a);
}
if (!files.length) {
	process.stderr.write('usage: realpath [-e|-f|-m|-s] PATH...\n');
	process.exit(1);
}

function errno(e) {
	if (typeof e === 'number') return Math.abs(e);
	if (e && typeof e.errno === 'number') return Math.abs(e.errno);
	return 0;
}

function lexicalPath(input) {
	var abs = input.charAt(0) === '/' ? input : ((process.cwd() || '/') + '/' + input);
	var parts = abs.split('/');
	var out = [];
	parts.forEach(function (s) {
		if (s === '' || s === '.') return;
		if (s === '..') { out.pop(); return; }
		out.push(s);
	});
	return '/' + out.join('/');
}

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
				if (n === 22) { out.push(c); return step(); }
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
	if (lexical) {
		process.stdout.write(lexicalPath(f) + '\n');
		return next();
	}
	resolveLinks(f, mode, function (err, path) {
		if (err) {
			process.stderr.write('realpath: ' + f + ': No such file or directory\n');
			status = 1;
			return next();
		}
		process.stdout.write(path + '\n');
		next();
	});
})();
