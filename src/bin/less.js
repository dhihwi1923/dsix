#!/usr/bin/env node
// less — page through input, with forward and backward movement.
//
// Keys: space/f next page, b back, g/G first/last, /PATTERN search, q quit.
'use strict';
var fs = require('fs');

var files = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
if (!files.length) files = ['-'];

function ttySize(cb) {
	fs.readFile('/proc/tty/size', 'utf8', function (err, text) {
		if (err) return cb(24, 80);
		var p = String(text).trim().split(/\s+/);
		cb(parseInt(p[0], 10) || 24, parseInt(p[1], 10) || 80);
	});
}

function readAll(f, cb) {
	if (f === '-') {
		var chunks = [];
		process.stdin.on('data', function (c) { chunks.push(String(c)); });
		process.stdin.on('end', function () { cb(null, chunks.join('')); });
		process.stdin.resume();
		return;
	}
	fs.readFile(f, 'utf8', function (err, t) { cb(err, t); });
}

// single-key mode: no echo, no line buffering
function rawMode(on, cb) {
	if (on) {
		fs.writeFile('/proc/tty/icanon', '0', function () {
			fs.writeFile('/proc/tty/echo', '0', function () { cb(); });
		});
	} else {
		fs.writeFile('/proc/tty/icanon', '1', function () {
			fs.writeFile('/proc/tty/echo', '1', function () { cb(); });
		});
	}
}

function pager(text, start, cb) {
	var search = '';
	ttySize(function (rows, cols) {
		var lines = text.split('\n');
		if (lines.length && lines[lines.length - 1] === '') lines.pop();
		var pos = start || 0;

		function pageLen() { return Math.max(1, rows - 2); }
		function draw() {
			var out = '\x1b[H\x1b[2J';
			for (var i = 0; i < pageLen() && pos + i < lines.length; i++)
				out += lines[pos + i].slice(0, cols) + '\r\n';
			var pct = lines.length ? Math.min(100, Math.round((pos + pageLen()) * 100 / lines.length)) : 100;
			out += '\x1b[' + rows + ';1H' + '--Less--(' + pct + '%)';
			process.stdout.write(out);
		}

		rawMode(true, function () {
			draw();
			function onKey(c) {
				var s = String(c);
				for (var i = 0; i < s.length; i++) {
					var k = s[i];
					if (k === 'q' || k === 'Q' || k === '\x03') {
						process.stdin.removeListener('data', onKey);
						return rawMode(false, function () {
							process.stdout.write('\x1b[H\x1b[2J');
							cb();
						});
					}
					if (k === ' ') pos += pageLen();
					else if (k === 'f') { pos += pageLen(); }
					else if (k === 'b' || k === '\x02') { pos -= pageLen(); }
					else if (k === '\n' || k === '\r') pos += 1;
					else if (k === '/') {
						// switch back to line mode just to read the pattern
						process.stdin.removeListener('data', onKey);
						rawMode(false, function () {
							process.stdout.write('\r\n/');
							var pat = '';
							function onPat(d) {
								var t = String(d);
								for (var j = 0; j < t.length; j++) {
									if (t[j] === '\n' || t[j] === '\r') {
										process.stdin.removeListener('data', onPat);
										var found = -1;
										for (var m = pos + 1; m < lines.length; m++) {
											if (lines[m].indexOf(pat) >= 0) { found = m; break; }
										}
										if (found >= 0) pos = found;
										rawMode(true, function () { draw(); });
										process.stdin.on('data', onKey);
										return;
									}
									pat += t[j];
								}
							}
							process.stdin.on('data', onPat);
							process.stdin.resume();
						});
					}
					else if (k === 'G') pos = Math.max(0, lines.length - pageLen());
					if (pos < 0) pos = 0;
					if (pos >= lines.length) {
						process.stdin.removeListener('data', onKey);
						return rawMode(false, function () {
							process.stdout.write('\x1b[H\x1b[2J');
							cb();
						});
					}
				}
				draw();
			}
			process.stdin.on('data', onKey);
			process.stdin.resume();
		});
	});
}

var queue = files.slice();
var status = 0;
(function next() {
	var f = queue.shift();
	if (!f) return process.exit(status);
	readAll(f, function (err, text) {
		if (err) {
			process.stderr.write('less: ' + f + ': ' + (err.code || err.message) + '\n');
			status = 1;
			return next();
		}
		if (queue.length) process.stdout.write('::::::::::::::\r\n' + f + '\r\n::::::::::::::\r\n');
		pager(String(text), 0, next);
	});
})();
