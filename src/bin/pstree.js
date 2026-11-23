#!/usr/bin/env node
// pstree — show the process tree.
'use strict';
var fs = require('fs');

fs.readdir('/proc', function (err, entries) {
	var pids = (entries || []).filter(function (e) { return /^[0-9]+$/.test(e); }).map(Number);
	if (!pids.length) process.exit(1);
	var procs = {};
	var left = pids.length;
	pids.forEach(function (pid) {
		fs.readFile('/proc/' + pid + '/stat', 'utf-8', function (e, t) {
			var comm = '?', ppid = 0;
			if (!e) {
				var m = /^(\d+) \((.*)\) (\S) (\d+)/.exec(String(t));
				if (m) { comm = m[2]; ppid = parseInt(m[4], 10); }
			}
			procs[pid] = { pid: pid, ppid: ppid, comm: comm, children: [] };
			if (--left === 0) render();
		});
	});

	function render() {
		var roots = [];
		Object.keys(procs).forEach(function (k) {
			var p = procs[k];
			if (p.ppid && procs[p.ppid]) procs[p.ppid].children.push(p);
			else roots.push(p);
		});
		var lines = [];
		function walk(p, prefix, last, isRoot) {
			var label = p.comm + '(' + p.pid + ')';
			if (isRoot) lines.push(label);
			else lines.push(prefix + (last ? '`-- ' : '|-- ') + label);
			var kids = p.children.sort(function (a, b) { return a.pid - b.pid; });
			for (var i = 0; i < kids.length; i++)
				walk(kids[i], prefix + (isRoot ? '' : (last ? '    ' : '|   ')), i === kids.length - 1, false);
		}
		roots.sort(function (a, b) { return a.pid - b.pid; });
		roots.forEach(function (r, idx) { walk(r, '', idx === roots.length - 1, true); });
		process.stdout.write(lines.join('\n') + '\n', function () { process.exit(0); });
	}
});
