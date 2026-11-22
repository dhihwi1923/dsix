#!/usr/bin/env node
// df — the browser filesystem, reported as one mounted filesystem.
'use strict';

var fs = require('fs');

// The writable layer lives in memory; there is no real quota to ask
// for, so report a fixed budget and the bytes actually in use.
var TOTAL = 32 * 1024 * 1024;

function walk(p, done) {
	fs.stat(p, function (err, st) {
		if (err) return done(0);
		if (!st.isDirectory()) return done(st.size);
		fs.readdir(p, function (e2, names) {
			if (e2) return done(0);
			var total = 0, i = 0;
			(function next() {
				if (i >= names.length) return done(total);
				walk((p === '/' ? '' : p) + '/' + names[i++], function (n) { total += n; next(); });
			})();
		});
	});
}

function fmt(n, human) {
	if (!human) return String(Math.round(n / 1024));
	if (n < 1024 * 1024) return Math.round(n / 1024) + 'K';
	return (n / 1024 / 1024).toFixed(1) + 'M';
}

var human = process.argv.indexOf('-h') >= 0;

// process.exit() drops writes that are still queued, so always let the
// last write finish first (this showed up as `df` printing its header
// but not its data row).
function exitSoon(code) {
	process.stdout.write('', function () { process.exit(code); });
}


walk('/', function (used) {
	var avail = Math.max(0, TOTAL - used);
	process.stdout.write('Filesystem      Size    Used   Avail  Mounted on\n');
	process.stdout.write(
		'browsix       ' + fmt(TOTAL, human).padStart(6) + '  ' +
		fmt(used, human).padStart(6) + '  ' + fmt(avail, human).padStart(6) + '  /\n',
		function () { exitSoon(0); });
});
