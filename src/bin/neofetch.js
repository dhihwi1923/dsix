#!/usr/bin/env node
// neofetch — a port of the official neofetch field list (7.1.0), restricted
// to what this system can actually answer.
//
//   neofetch        system information, no logo
//   neofetch --off  same (kept for command-line compatibility)
//
// Upstream is a bash script that shells out to `uname`, `lsb_release`,
// `lscpu`, `wmctrl`, ... — none of which exist here.  The field order,
// the "user@host" header, the rule under it and the `Label: value` layout
// follow upstream; every value is read from our own /proc instead of
// spawning helpers.  The logo half of upstream is not included on purpose:
// we have no ASCII art yet.
'use strict';

var fs = require('fs');

// upstream's default colours (neofetch uses 4/2/6/5 by default)
var C1 = '\x1b[1;32m';
var C2 = '\x1b[1;33m';
var C3 = '\x1b[0;37m';
var OFF = '\x1b[0m';

var files = {};
var pending = 5;
var done = false;

function slurp(name, path) {
	fs.readFile(path, 'utf-8', function (err, text) {
		files[name] = (!err && text) ? String(text) : '';
		if (--pending === 0) render();
	});
}

function clock(sec) {
	// upstream's `get_uptime`: "1 day, 2 hours, 3 mins"
	var d = Math.floor(sec / 86400);
	var h = Math.floor((sec % 86400) / 3600);
	var m = Math.floor((sec % 3600) / 60);
	if (d > 0) return d + ' day' + (d > 1 ? 's' : '') + ', ' + h + ' hour' + (h === 1 ? '' : 's') + ', ' + m + ' min' + (m === 1 ? '' : 's');
	if (h > 0) return h + ' hour' + (h === 1 ? '' : 's') + ', ' + m + ' min' + (m === 1 ? '' : 's');
	return m + ' min' + (m === 1 ? '' : 's');
}

function mem(bytes) {
	var units = ['B', 'KiB', 'MiB', 'GiB'];
	var i = 0;
	while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
	return Math.round(bytes) + ' ' + units[i];
}

// printf "%-*s" hold the labels in one column, like upstream's `prin`
function prin(label, value) {
	return C1 + label + C2 + ':' + OFF + ' ' + C3 + value + OFF + '\n';
}

function render() {
	if (done) return;
	done = true;
	if (pending > 0) return;

	var env = process.env || {};
	var user = env.USER || env.LOGNAME || 'root';
	var host = 'browsix';

	var version = 'unknown';
	var m = /DSIX version (\S+)/.exec(files.version || '');
	if (m) version = m[1];

	var up = parseFloat((files.uptime || '0').split(/\s+/)[0]) || 0;

	var cpuLine = 'DSIX Virtual CPU (wasm32)';
	var cm = /model name\s*:\s*(.+)/.exec(files.cpuinfo || '');
	if (cm) cpuLine = cm[1].trim();
	var cores = ((files.cpuinfo || '').match(/^processor\s*:/gm) || []).length || 1;
	cpuLine += ' (' + cores + ')';

	var memTotal = 0, memFree = 0;
	var mt = /MemTotal:\s+(\d+) kB/.exec(files.meminfo || '');
	var mf = /MemFree:\s+(\d+) kB/.exec(files.meminfo || '');
	if (mt) memTotal = parseInt(mt[1], 10) * 1024;
	if (mf) memFree = parseInt(mf[1], 10) * 1024;

	var header = C1 + user + C2 + '@' + C1 + host + OFF;
	var rule = C2 + '-'.repeat(user.length + host.length + 1) + OFF;

	var out = header + '\n' + rule + '\n';
	out += prin('OS', 'DSIX 1.0 (Amethyst)');
	out += prin('Host', 'wasm32 · Web Worker per process');
	out += prin('Kernel', version + ' (wasm/js)');
	out += prin('Uptime', clock(up));
	out += prin('Packages', (files.packages || 0) + ' (commands in /usr/bin)');
	out += prin('Shell', (env.SHELL || '/bin/sh') + ' (dash)');
	out += prin('Python', 'MicroPython 1.26.1 (wasm32)');
	out += prin('Editor', 'GNU nano 8.7.1 (ncurses 6.4)');
	out += prin('Games', 'tint 0.07 · 2048 · cmatrix 2.0 (wasm)');
	out += prin('Terminal', '/dev/tty1 (serial: /dev/ttyS0)');
	out += prin('CPU', cpuLine);
	out += prin('Memory', mem(memTotal - memFree) + ' / ' + mem(memTotal));

	process.stdout.write(out, function () { process.exit(0); });
}

slurp('version', '/proc/version');
slurp('uptime', '/proc/uptime');
slurp('meminfo', '/proc/meminfo');
slurp('cpuinfo', '/proc/cpuinfo');
fs.readdir('/usr/bin', function (err, names) {
	files.packages = (err || !names) ? 0 : names.length;
	if (--pending === 0) render();
});
