#!/usr/bin/env node
// su — switch user by starting a shell with the target identity.
//
// There are no real credentials on this system beyond /etc/shadow, and the
// kernel learns the identity from the environment at spawn time
// (BROWSIX_UID), which is what /proc/<pid>/status reports.
'use strict';
var fs = require('fs');
var child_process = require('child_process');
// djb2 with a per-entry salt. Not a security hash -- there is no adversary
// here, only "do the two prompts match" -- but deterministic and cheap.
function djb2(s) {
	var h = 5381;
	for (var i = 0; i < s.length; i++)
		h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
	return ('00000000' + h.toString(16)).slice(-8);
}
function newSalt() {
	var out = '';
	for (var i = 0; i < 8; i++)
		out += '0123456789abcdef'[(Math.random() * 16) | 0];
	return out;
}
// stored format: <salt>$<hash>
function makeHash(password, salt) {
	return salt + '$' + djb2(salt + ':' + password);
}
function saltOf(stored) {
	var i = stored.indexOf('$');
	return i < 0 ? '' : stored.slice(0, i);
}
function verify(stored, password) {
	if (!stored) return true;             // no password set
	return makeHash(password, saltOf(stored)) === stored;
}



// su [-c COMMAND] [USER]
var argv = process.argv.slice(2);
var command = null, target = null;
for (var i = 0; i < argv.length; i++) {
	if (argv[i] === '-c' && i + 1 < argv.length) command = argv[++i];
	else if (argv[i].charAt(0) === '-') continue;      // -l/-m and friends
	else if (target === null) target = argv[i];
}
target = target || 'root';

function fail(msg) {
	process.stderr.write('su: ' + msg + '\n', function () { process.exit(1); });
}

function readOr(path, cb) {
	fs.readFile(path, 'utf-8', function (err, text) { cb(err ? '' : String(text)); });
}

function parsePasswd(text) {
	var out = {};
	text.split('\n').forEach(function (line) {
		var f = line.split(':');
		if (f.length > 3) out[f[0]] = { uid: f[2], gid: f[3], home: f[5] || '/' };
	});
	return out;
}

function hashOf(text, user) {
	var out = null;
	text.split('\n').forEach(function (line) {
		var f = line.split(':');
		if (f[0] === user) out = f[1] || '';
	});
	return out;
}

// Read one line from stdin with echo off.  Everything here is async:
// browser-node's *Sync fs entry points are broken (they throw), so a
// writeFileSync('/proc/tty/echo') would silently leave echo on.
function ttyEcho(value, cb) {
	if (value === null)
		fs.readFile('/proc/tty/echo', 'utf-8', function (e, t) {
			cb(e ? '' : String(t).trim());
		});
	else
		fs.writeFile('/proc/tty/echo', value, function () { cb(null); });
}

function ask(prompt, cb) {
	// turn echo off *before* printing the prompt: otherwise a fast typist
	// can get a character echoed into the terminal before it takes effect
	ttyEcho(null, function (prev) {
		ttyEcho('0', function () {
			process.stderr.write(prompt);
			var buf = '';
			function finish() {
				process.stdin.removeListener('data', onData);
				ttyEcho(prev || '1', function () {
					process.stderr.write('\n');
					cb(buf);
				});
			}
			function onData(c) {
				var s = String(c);
				for (var i = 0; i < s.length; i++) {
					if (s[i] === '\n') return finish();
					if (s[i] !== '\r') buf += s[i];
				}
			}
			process.stdin.on('data', onData);
			process.stdin.resume();
		});
	});
}

readOr('/etc/passwd', function (passwdText) {
	var users = parsePasswd(passwdText);
	if (!users[target])
		return fail('user ' + target + ' does not exist');

	readOr('/etc/shadow', function (shadowText) {
		var stored = hashOf(shadowText, target);
		if (!stored) {
			start(users[target]);
			return;
		}
		ask('Password: ', function (typed) {
			if (makeHash(typed, saltOf(stored)) !== stored)
				return fail('Authentication failure');
			start(users[target]);
		});
	});
});

function start(info) {
	var env = {};
	for (var k in process.env) env[k] = process.env[k];
	env.USER = target;
	env.LOGNAME = target;
	env.HOME = info.home || '/';
	env.SHELL = '/bin/sh';
	env.BROWSIX_UID = info.uid;
	env.BROWSIX_GID = info.gid;
	// getuid() inside the browser is the host's, so spell out the prompt
	if (command === null) env.PS1 = (String(info.uid) === '0') ? '# ' : '$ ';
	var shellArgs = command === null ? ['-i'] : ['-c', command];
	var child = child_process.spawn('/bin/sh', shellArgs, { stdio: [0, 1, 2], env: env });
	child.on('error', function (e) { fail(String(e)); });
	child.on('exit', function (code, signal) {
		process.exit(signal ? 128 + signal : (code || 0));
	});
}
