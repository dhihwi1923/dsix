#!/usr/bin/env node
// uptime — how long the kernel has been running, plus the load average.
'use strict';
var fs = require('fs');

function clock(sec) {
	var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60);
	var s = Math.floor(sec % 60);
	var pad = function (n) { return (n < 10 ? '0' : '') + n; };
	return pad(h) + ':' + pad(m) + ':' + pad(s);
}

function human(sec) {
	if (sec < 60) return Math.floor(sec) + ' sec';
	var d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
	var out = [];
	if (d) out.push(d + ' day' + (d > 1 ? 's' : ''));
	if (h) out.push(h + ' hr');
	if (m) out.push(m + ' min');
	return out.length ? out.join(', ') : '0 min';
}

fs.readFile('/proc/uptime', 'utf-8', function (err, text) {
	var up = 0;
	if (!err && text) up = parseFloat(String(text).split(/\s+/)[0]) || 0;
	fs.readFile('/proc/loadavg', 'utf-8', function (e2, load) {
		var l = (!e2 && load) ? String(load).trim().split(/\s+/).slice(0, 3).join(' ') : '0.00 0.00 0.00';
		var line = ' ' + clock(up) + ' up ' + human(up) + ',  1 user,  load average: ' + l + '\n';
		process.stdout.write(line, function () { process.exit(0); });
	});
});
