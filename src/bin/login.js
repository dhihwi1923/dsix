#!/usr/bin/env node
// login — the console login prompt.
//
//   * a user with no password logs straight in (browsix)
//   * root with no password is refused: an unset root password is a hole
//   * a user with a password gets one Password: prompt (echo off)
// On success it prints /etc/motd and starts a shell as that user; when the
// shell exits login exits too and the front-end starts a fresh login (the
// getty behaviour, which keeps every session's stdin clean).
'use strict';
var fs = require('fs');
var child_process = require('child_process');

// ^C can interrupt a pending read; browser-node reports that as an 'error'
// event on stdin and an unhandled one would kill login.
process.stdin.on('error', function () {});

// Test hook: the front-end drops this when the page is opened with ?user=.
var AUTO = '/tmp/.autologin';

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

// Read one line, with echo off when `secret` is set.  Reports EOF as null.
function readLine(prompt, secret, cb) {
	if (prompt) process.stdout.write(prompt);

	var go = function (restore) {
		var buf = '';
		var done = false;

		function finish(value) {
			if (done) return;
			done = true;
			process.stdin.removeListener('data', onData);
			process.stdin.removeListener('end', onEnd);
			var after = function () {
				if (secret) process.stdout.write('\n');
				cb(value);
			};
			if (restore !== null) ttyEcho(restore, after);
			else after();
		}

		function onData(c) {
			var s = String(c);
			for (var i = 0; i < s.length; i++) {
				if (s[i] === '\n') return finish(buf);
				if (s[i] !== '\r') buf += s[i];
			}
		}

		function onEnd() { finish(null); }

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
		if (f.length > 3)
			out[f[0]] = { uid: f[2], gid: f[3], home: f[5] || '/', shell: f[6] || '/bin/sh' };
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

function startShell(info, user) {
	var env = {};
	for (var k in process.env) env[k] = process.env[k];
	env.USER = user;
	env.LOGNAME = user;
	env.HOME = info.home;
	// the shell starts in /; /etc/profile is what moves it to the home
	// directory (and unsets the marker afterwards)
	env.ENV = '/etc/profile';
	env.DSIX_LOGIN_HOME = info.home;
	env.SHELL = info.shell;
	env.BROWSIX_UID = info.uid;
	env.BROWSIX_GID = info.gid;
	// the shell's own getuid() is the browser's (always 0), so the prompt
	// has to say who we are explicitly
	env.PS1 = (String(info.uid) === '0') ? '# ' : '$ ';

	var child = child_process.spawn(info.shell, ['-i'], { stdio: [0, 1, 2], env: env });
	child.on('error', function (e) {
		process.stdout.write('\nlogin: cannot start ' + info.shell + ': ' + e + '\n');
		process.exit(1);
	});
	child.on('exit', function (code, signal) {
		// a clean shell exit hands over to a fresh login; an abnormal one
		// propagates so the front-end can show the recovery path
		process.exit(code === 0 ? 0 : (code === undefined || code === null ? 1 : code));
	});
}

function success(info, user) {
	readOr('/etc/motd', function (text) {
		if (text) process.stdout.write(text.replace(/\n?$/, '\n'));
		startShell(info, user);
	});
}

// ---- the prompt -----------------------------------------------------

function prompt() {
	readOr('/etc/hostname', function (host) {
		host = (host || '').trim() || 'browsix';
		readLine('\n' + host + ' login: ', false, function (user) {
			if (user === null) process.exit(42);   // ^D: leave the console
			user = user.trim();
			if (!user) return prompt();

			readOr('/etc/passwd', function (passwdText) {
				var table = users(passwdText);
				if (!table[user]) {
					process.stdout.write('Login incorrect\n');
					return prompt();
				}
				readOr('/etc/shadow', function (shadowText) {
					var stored = hashOf(shadowText, user) || '';
					var info = table[user];
					if (!stored) {
						if (user === 'root') {
							process.stdout.write('Login refused: root has no password set\n');
							return prompt();
						}
						return success(info, user);
					}
					readLine('Password: ', true, function (typed) {
						if (typed === null) process.exit(42);
						if (!verify(stored, typed)) {
							process.stdout.write('Login incorrect\n');
							return prompt();
						}
						success(info, user);
					});
				});
			});
		});
	});
}

// A one-shot ?user=NAME marker logs straight in (tests automate this).
fs.readFile(AUTO, 'utf-8', function (err, text) {
	if (err || !text) {
		prompt();
		return;
	}
	var user = String(text).trim();
	fs.unlink(AUTO, function () {});
	readOr('/etc/passwd', function (passwdText) {
		var table = users(passwdText);
		if (table[user]) success(table[user], user);
		else prompt();
	});
});
