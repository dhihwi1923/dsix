#!/usr/bin/env node
// neofetch — the whole system in one screen.
//
// Everything comes out of the kernel's own /proc: the release string from
// /proc/version, the live counters from /proc/uptime and /proc/meminfo,
// and the package count from /usr/bin.  No browser globals are touched
// here, so it works the same in a worker or in a pipe.
'use strict';

var fs = require('fs');

var C = {
	reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
	green: '\x1b[32m', cyan: '\x1b[36m', yellow: '\x1b[33m',
	magenta: '\x1b[35m', blue: '\x1b[34m', white: '\x1b[37m',
};

// The logo is drawn with a fixed inner width and padded in code, because
// hand-aligned art in a proportional editor never survives a terminal.
function visibleLen(s) {
	return s.replace(/\x1b\[[0-9;]*m/g, '').length;
}

function boxLogo(lines, width) {
	var out = ['  \x1b[32m╭' + '─'.repeat(width) + '╮\x1b[0m'];
	for (var i = 0; i < lines.length; i++) {
		var pad = Math.max(0, width - visibleLen(lines[i]));
		out.push('  \x1b[32m│\x1b[0m' + lines[i] + ' '.repeat(pad) + '\x1b[32m│\x1b[0m');
	}
	out.push('  \x1b[32m╰' + '─'.repeat(width) + '╯\x1b[0m');
	return out;
}

var LOGO = boxLogo([
	' \x1b[1;32mBrowsix\x1b[0m',
	' \x1b[2mReborn\x1b[0m',
	'',
	' \x1b[2mPOSIX in JS\x1b[0m',
	' \x1b[2mnot a VM   \x1b[0m',
], 16);

var reads = {};
var pending = 0;
var done = false;

function fetch(name, path) {
	pending++;
	reads[name] = '';
	fs.readFile(path, 'utf-8', function (err, text) {
		if (!err && text) reads[name] = String(text);
		if (--pending === 0) render();
	});
}

function clock(sec) {
	var d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600);
	var m = Math.floor(sec % 3600 / 60);
	var out = [];
	if (d) out.push(d + 'd');
	if (h) out.push(h + 'h');
	out.push(m + 'm');
	return out.join(' ');
}

function bytes(n) {
	var units = ['B', 'KB', 'MB', 'GB'];
	var i = 0;
	while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
	return (n < 10 ? n.toFixed(1) : Math.round(n)) + units[i];
}

function field(label, value) {
	return '\x1b[1;32m' + label + '\x1b[0m' + '\x1b[1m:\x1b[0m ' + value;
}

function render() {
	if (done) return;
	done = true;

	var env = process.env || {};
	var user = env.USER || env.LOGNAME || 'root';
	var host = 'browsix';
	var release = 'unknown';
	var m = /Browsix version (\S+)/.exec(reads.version || '');
	if (m) release = m[1];

	var up = parseFloat((reads.uptime || '0').split(/\s+/)[0]) || 0;

	var memTotal = 0, memUsed = 0;
	var mt = /MemTotal:\s+(\d+) kB/.exec(reads.meminfo || '');
	var mu = /MemFree:\s+(\d+) kB/.exec(reads.meminfo || '');
	if (mt) memTotal = parseInt(mt[1], 10) * 1024;
	if (mu) memUsed = Math.max(0, memTotal - parseInt(mu[1], 10) * 1024);

	var cpus = ((reads.cpuinfo || '').match(/^processor\s*:/gm) || []).length || 1;

	var info = [
		'\x1b[1;32m' + user + '\x1b[0m@\x1b[1;32m' + host + '\x1b[0m',
		'\x1b[2m────────────────────────────\x1b[0m',
		field('OS', 'Browsix Reborn ' + release),
		field('Kernel', 'wasm/js · ' + cpus + ' vCPU · Web Worker per process'),
		field('Uptime', clock(up)),
		field('Shell', (env.SHELL || '/bin/sh') + ' (dash)'),
		field('Terminal', '/dev/tty1'),
		field('Packages', reads.packages + ' commands in /usr/bin'),
		field('Memory', bytes(memUsed) + ' / ' + bytes(memTotal)),
		'\x1b[2m────────────────────────────\x1b[0m',
	];

	var lines = [];
	var rows = Math.max(LOGO.length, info.length);
	for (var i = 0; i < rows; i++) {
		lines.push((LOGO[i] || '                    ') + '  ' + (info[i] || ''));
	}
	lines.push('');
	process.stdout.write(lines.join('\n') + '\n', function () { process.exit(0); });
}

fetch('version', '/proc/version');
fetch('uptime', '/proc/uptime');
fetch('meminfo', '/proc/meminfo');
fetch('cpuinfo', '/proc/cpuinfo');
fs.readdir('/usr/bin', function (err, names) {
	var n = (err || !names) ? 0 : names.length;
	// the fetch() callbacks may already have run; fold this one in
	if (pending === 0) return;
	pending--;
	reads.packages = n;
	if (pending === 0) render();
});
