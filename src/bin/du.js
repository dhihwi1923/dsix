#!/usr/bin/env node
// du — total bytes per directory tree.  -s summary, -h human, -a files too.
'use strict';

var fs = require('fs');
var args = process.argv.slice(2);
var summary = false, human = false, showFiles = false, paths = [];
for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (a === '-s') summary = true;
	else if (a === '-h') human = true;
	else if (a === '-a') showFiles = true;
	else if (a.charAt(0) === '-' && a.length > 1) { process.stderr.write('du: invalid option "' + a + '"\n'); process.exit(2); }
	else paths.push(a);
}
if (!paths.length) paths = ['.'];

function fmt(n) {
	if (!human) return String(n);
	if (n < 1024) return n + 'B';
	if (n < 1024 * 1024) return Math.round(n / 1024) + 'K';
	return (n / 1024 / 1024).toFixed(1) + 'M';
}

var out = [];

function walk(p, done) {
	fs.stat(p, function (err, st) {
		if (err) return done(0);
		if (!st.isDirectory()) {
			if (showFiles) out.push(fmt(st.size) + '\t' + p);
			return done(st.size);
		}
		fs.readdir(p, function (e2, names) {
			if (e2) return done(0);
			var total = 0, i = 0;
			(function next() {
				if (i >= names.length) {
					if (!summary || paths.indexOf(p) >= 0 || summary && p === paths[0])
						out.push(fmt(total) + '\t' + p);
					return done(total);
				}
				var child = (p === '/' ? '' : p) + '/' + names[i++];
				walk(child, function (n) { total += n; next(); });
			})();
		});
	});
}

var idx = 0;
(function nextPath() {
	if (idx >= paths.length) {
		return process.stdout.write(out.join('\n') + (out.length ? '\n' : ''),
			function () { process.exit(0); });
	}
	var p = paths[idx++];
	// with -s only the top-level total is shown
	var before = out.length;
	walk(p, function () {
		if (summary) {
			// drop child entries, keep only the total for this path
			var kept = out.slice(before).filter(function (l) { return l.split('\t')[1] === p; });
			out = out.slice(0, before).concat(kept);
		}
		nextPath();
	});
})();
