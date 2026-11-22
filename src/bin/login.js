#!/usr/bin/env node
// login — the console login prompt.
//
// Runs as the first process on the terminal.  Rules:
//   * a user with no password logs straight in (browsix)
//   * root with no password is refused: an unset root password is a
//     security hole, not a convenience
//   * a user with a password gets one Password: prompt (echo off)
// On success it prints /etc/motd and starts a shell as that user; when the
// shell exits we come back to the login prompt, like a real console.
'use strict';
var fs = require('fs');
var child_process = require('child_process');

var DEFAULT_USER = 'browsix';

// Test hook: the front-end drops /tmp/.autologin when the page is opened
// with ?user=NAME.  Consumed once, so a reload goes back to the prompt.
var AUTO = '/tmp/.autologin';

// ^C can interrupt a pending read; browser-node reports that as an
// 'error' event on stdin, and an unhandled one crashes the process.
process.stdin.on('error', function () {});

function djb2(s) {
	var h = 5381;
	for (var i = 0; i < s.length; i++)
		h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
	return ('00000000' + h.toString(16)).slice(-8);
}
function saltOf(stored) {
	var i = stored.indexOf('$');
	return i < 0 ? '' : stored.slice(0, i);
}
function verify(stored, password) {
	return (saltOf(stored) + '$' + djb2(saltOf(stored) + ':' + password)) === stored;
}

function readOr(path, cb) {
	fs.readFile(path, 'utf-8', function (err, text) { cb(err ? '' : String(text)); });
}

function ttyEcho(value, cb) {
	if (value === null)
		fs.readFile('/proc/tty/echo', 'utf-8', function (e, t) {
			cb(e ? '' : String(t).trim());
		});
	else
		fs.writeFile('/proc/tty/echo', value, function () { cb(null); });
}

// Read one line; with echo off when `secret` is set.
function readLine(prompt, secret, cb) {
	if (prompt) process.stdout.write(prompt);
	var go = function (restore) {
		var buf = '';
		function finish() {
			process.stdin.removeListener('data', onData);
			var done = function () {
				if (secret) process.stdout.write('\n');
				cb(buf);
			};
			if (restore !== null) ttyEcho(restore, done);
			else done();
		}
		function onData(c) {
			var s = String(c);
			for (var i = 0; i < s.length; i++) {
				if (s[i] === '\n') return finish();
				if (s[i] !== '\r') buf += s[i];
			}
		}
		function onEnd() {
			process.stdin.removeListener('end', onEnd);
			process.stdin.removeListener('data', onData);
			cb(null);
		}
		process.stdin.on('end', onEnd);
		process.stdin.on('data', onData);
		process.stdin.resume();
	};
	if (!secret) { go(null); return; }
	ttyEcho(null, function (prev) {
		ttyEcho('0', function () { go(prev || '1'); });
	});
}

function users(text) {
	var out = {};
	text.split('\n').forEach(function (line) {
		var f = line.split(':');
		if (f.length > 3) out[f[0]] = { uid: f[2], gid: f[3], home: f[5] || '/', shell: f[6] || '/bin/sh' };
	});
	return out;
}

function hashOf(text, user) {
	var found = null;
	text.split('\n').forEach(function (line) {
		var f = line.split(':');
		if (f[0] === user) found = f[1] || '';
	});
	return found;
}

function motd(cb) {
	readOr('/etc/motd', function (text) {
		if (text) process.stdout.write(text.replace(/\n?$/, '\n'));
		cb();
	});
}

function startShell(info, user) {
	var env = {};
	for (var k in process.env) env[k] = process.env[k];
	env.USER = user;
	env.LOGNAME = user;
	env.HOME = info.home;
	env.SHELL = info.shell;
	env.BROWSIX_UID = info.uid;
	env.BROWSIX_GID = info.gid;
	var child = child_process.spawn(info.shell, ['-i'], { stdio: [0, 1, 2], env: env });
	child.on('error', function (e) {
		process.stdout.write('login: cannot start ' + info.shell + ': ' + e + '\n');
		function autoLogin(cb) {
	fs.readFile(AUTO, 'utf-8', function (err, text) {
		if (err || !text) return cb(null);
		fs.unlink(AUTO, function () {});
		cb(String(text).trim());
	});
}

autoLogin(function (user) {
	if (user) {
		readOr('/etc/passwd', function (passwdText) {
			var table = users(passwdText);
			if (table[user]) return success(table[user], user);
			prompt();
		});
		return;
	}
	prompt();
});
	});
	child.on('exit', function (code, signal) {
		// A fresh login process gets a fresh stdin; reusing this one after
		// the shell has exited leaves it with a stream that never delivers
		// again.  The front-end restarts us (getty behaviour).
		process.exit(0);
	});
}

function prompt() {
	readOr('/etc/hostname', function (host) {
		host = (host || '').trim() || 'browsix';
		readLine('\n' + host + ' login: ', false, function (user) {
			if (user === null) process.exit(42);   // ^D: no more logins
			user = user.trim();
			if (!user) return function autoLogin(cb) {
	fs.readFile(AUTO, 'utf-8', function (err, text) {
		if (err || !text) return cb(null);
		fs.unlink(AUTO, function () {});
		cb(String(text).trim());
	});
}

autoLogin(function (user) {
	if (user) {
		readOr('/etc/passwd', function (passwdText) {
			var table = users(passwdText);
			if (table[user]) return success(table[user], user);
			prompt();
		});
		return;
	}
	prompt();
});
			readOr('/etc/passwd', function (passwdText) {
				var table = users(passwdText);
				if (!table[user]) {
					process.stdout.write('Login incorrect\n');
					return function autoLogin(cb) {
	fs.readFile(AUTO, 'utf-8', function (err, text) {
		if (err || !text) return cb(null);
		fs.unlink(AUTO, function () {});
		cb(String(text).trim());
	});
}

autoLogin(function (user) {
	if (user) {
		readOr('/etc/passwd', function (passwdText) {
			var table = users(passwdText);
			if (table[user]) return success(table[user], user);
			prompt();
		});
		return;
	}
	prompt();
});
				}
				readOr('/etc/shadow', function (shadowText) {
					var stored = hashOf(shadowText, user) || '';
					var info = table[user];
					if (!stored) {
						if (user === 'root') {
							// an empty root password must not be a way in
							process.stdout.write('Login refused: root has no password set\n');
							return function autoLogin(cb) {
	fs.readFile(AUTO, 'utf-8', function (err, text) {
		if (err || !text) return cb(null);
		fs.unlink(AUTO, function () {});
		cb(String(text).trim());
	});
}

autoLogin(function (user) {
	if (user) {
		readOr('/etc/passwd', function (passwdText) {
			var table = users(passwdText);
			if (table[user]) return success(table[user], user);
			prompt();
		});
		return;
	}
	prompt();
});
						}
						return success(info, user);
					}
					readLine('Password: ', true, function (typed) {
						if (!verify(stored, typed)) {
							process.stdout.write('Login incorrect\n');
							return function autoLogin(cb) {
	fs.readFile(AUTO, 'utf-8', function (err, text) {
		if (err || !text) return cb(null);
		fs.unlink(AUTO, function () {});
		cb(String(text).trim());
	});
}

autoLogin(function (user) {
	if (user) {
		readOr('/etc/passwd', function (passwdText) {
			var table = users(passwdText);
			if (table[user]) return success(table[user], user);
			prompt();
		});
		return;
	}
	prompt();
});
						}
						success(info, user);
					});
				});
			});
		});
	});
}

function success(info, user) {
	motd(function () {
		startShell(info, user);
	});
}

function autoLogin(cb) {
	fs.readFile(AUTO, 'utf-8', function (err, text) {
		if (err || !text) return cb(null);
		fs.unlink(AUTO, function () {});
		cb(String(text).trim());
	});
}

autoLogin(function (user) {
	if (user) {
		readOr('/etc/passwd', function (passwdText) {
			var table = users(passwdText);
			if (table[user]) return success(table[user], user);
			prompt();
		});
		return;
	}
	prompt();
});
