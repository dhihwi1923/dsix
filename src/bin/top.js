#!/usr/bin/env node
// top — a live view of the process table (from /proc).
//
//   top [-b] [-n TIMES] [-d SECONDS]
//
// There is no CPU accounting in this kernel, so %CPU stays 0.0; the useful
// columns are PID, user, state, memory and the command line.
'use strict';
var fs = require('fs');

var batch = false, times = -1, delay = 2;
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-b') batch = true;
	else if (a === '-n') times = parseInt(argv[++i], 10) || 1;
	else if (a === '-d') delay = parseFloat(argv[++i]) || 2;
	else if (a === '-h') {
		process.stdout.write('usage: top [-b] [-n TIMES] [-d SECONDS]\n');
		process.exit(0);
	}
}
if (batch && times < 0) times = 1;

function readOr(path, cb) { fs.readFile(path, 'utf8', function (e, t) { cb(e ? '' : String(t)); }); }

function collect(cb) {
	readOr('/proc/loadavg', function (load) {
		readOr('/proc/uptime', function (up) {
			fs.readdir('/proc', function (err, names) {
				var procs = [];
				var nums = (names || []).filter(function (n) { return /^[0-9]+$/.test(n); });
				var left = nums.length;
				if (!left) return cb(load, up, procs);
				nums.forEach(function (pid) {
					var p = { pid: pid };
					var need = 3;
					var done = function () { if (--need === 0) { procs.push(p); if (--left === 0) finish(); } };
					var finish = function () {
						procs.sort(function (a, b) { return Number(a.pid) - Number(b.pid); });
						cb(load, up, procs);
					};
					readOr('/proc/' + pid + '/comm', function (t) { p.comm = t.trim() || '?'; done(); });
					readOr('/proc/' + pid + '/cmdline', function (t) {
						p.cmd = t.replace(/\0/g, ' ').trim() || p.comm || '?';
						done();
					});
					readOr('/proc/' + pid + '/status', function (t) {
						var st = /State:\s+(\S+)/.exec(t);
						var uid = /Uid:\s+(\d+)/.exec(t);
						var rss = /VmRSS:\s+(\d+)/.exec(t);
						p.state = st ? st[1] : '?';
						p.uid = uid ? parseInt(uid[1], 10) : 0;
						p.rss = rss ? parseInt(rss[1], 10) : 0;
						done();
					});
				});
			});
		});
	});
}

function fmtTime(sec) {
	var m = Math.floor(sec / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
	if (d > 0) return d + 'd ' + (h % 24) + ':' + String(m % 60).padStart(2, '0');
	return String(h).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

function render(load, uptime, procs) {
	var up = parseFloat(uptime) || 0;
	var mt = Math.floor(up), hh = Math.floor(mt / 3600), mm = Math.floor((mt % 3600) / 60), ss = mt % 60;
	var out = '';
	out += 'top - ' + String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0') +
		' up ' + fmtTime(up) + ',  load average: ' + (load.trim() || '0.00 0.00 0.00') + '\n';
	var running = procs.filter(function (p) { return p.state === 'R'; }).length;
	var zombie = procs.filter(function (p) { return p.state === 'Z'; }).length;
	out += 'Tasks: ' + procs.length + ' total, ' + running + ' running, ' +
		(procs.length - running - zombie) + ' sleeping, ' + zombie + ' zombie\n\n';
	out += '  PID USER      STAT   RSS  COMMAND\n';
	procs.forEach(function (p) {
		out += String(p.pid).padStart(5, ' ') + ' ' +
			String(p.uid || 0).padEnd(9, ' ') + ' ' +
			String(p.state || '?').padEnd(4, ' ') + ' ' +
			String(p.rss || 0).padStart(5, ' ') + '  ' +
			(p.cmd || p.comm || '?').slice(0, 40) + '\n';
	});
	process.stdout.write(out);
}

var count = 0;
function tick() {
	collect(function (load, uptime, procs) {
		if (!batch) process.stdout.write('\x1b[H\x1b[2J');
		render(load, uptime, procs);
		count++;
		if (times > 0 && count >= times) {
			if (!batch) process.exit(0);
			process.exit(0);
		}
		setTimeout(tick, delay * 1000);
	});
}

function raw(on, cb) {
	if (!on) {
		return fs.writeFile('/proc/tty/icanon', '1', function () {
			fs.writeFile('/proc/tty/echo', '1', function () { cb && cb(); });
		});
	}
	fs.writeFile('/proc/tty/icanon', '0', function () {
		fs.writeFile('/proc/tty/echo', '0', function () { cb && cb(); });
	});
}

tick();
if (!batch) {
	raw(true, function () {
		process.stdin.on('data', function (c) {
			var s = String(c);
			if (s.indexOf('q') >= 0 || s.indexOf('\x03') >= 0) {
				raw(false, function () {
					process.stdout.write('\x1b[H\x1b[2J');
					process.exit(0);
				});
			}
		});
		process.stdin.resume();
	});
}
