#!/usr/bin/env node
// free — report memory usage (from /proc/meminfo).
//
//   free [-b|-k|-m|-g|-h]
'use strict';
var fs = require('fs');

var unit = 1024, label = 'KiB';
var arg = process.argv[2];
if (arg === '-b') { unit = 1; label = 'B'; }
else if (arg === '-m') { unit = 1024 * 1024; label = 'MiB'; }
else if (arg === '-g') { unit = 1024 * 1024 * 1024; label = 'GiB'; }
else if (arg === '-h') { unit = 0; label = 'human'; }

fs.readFile('/proc/meminfo', 'utf-8', function (err, text) {
	if (err) {
		process.stderr.write('free: no /proc/meminfo\n');
		process.exit(1);
	}
	var kv = {};
	String(text).split('\n').forEach(function (line) {
		var m = /^([A-Za-z_]+):\s+(\d+)/.exec(line);
		if (m) kv[m[1]] = parseInt(m[2], 10) * 1024;
	});
	var total = kv.MemTotal || 0;
	var freev = kv.MemFree || 0;
	var avail = kv.MemAvailable === undefined ? freev : kv.MemAvailable;
	var buffers = kv.Buffers || 0, cached = kv.Cached || 0;
	var used = total - freev - buffers - cached;
	function fmt(b) {
		if (unit === 0) {
			var u = ['B', 'KiB', 'MiB', 'GiB', 'TiB'], i = 0, v = b;
			while (v >= 1024 && i < 4) { v /= 1024; i++; }
			return (v < 10 ? v.toFixed(1) : String(Math.round(v))) + u[i];
		}
		return String(Math.round(b / unit));
	}
	var w = unit === 0 ? 8 : 11;
	function row(name, a, b) {
		var line = name.padEnd(7, ' ') + (unit === 0 ? fmt(a).padStart(9) : String(a).padStart(11)) +
			(b === undefined ? '' : (unit === 0 ? fmt(b).padStart(9) : String(b).padStart(11)));
		return line.replace(/\s+$/, '');
	}
	var out = '              total        used        free      shared  buff/cache   available\n';
	out += 'Mem:   ' + fmt(total).padStart(11) + fmt(used).padStart(12) +
		fmt(freev).padStart(12) + fmt(0).padStart(12) +
		fmt(buffers + cached).padStart(12) + fmt(avail).padStart(12) + '\n';
	if (kv.SwapTotal !== undefined)
		out += 'Swap:  ' + fmt(kv.SwapTotal).padStart(11) +
			fmt(kv.SwapTotal - (kv.SwapFree || 0)).padStart(12) + fmt(kv.SwapFree || 0).padStart(12) + '\n';
	process.stdout.write(out, function () { process.exit(0); });
});
