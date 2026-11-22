#!/usr/bin/env node
// passwd — set a password in /etc/shadow.
//
// Only the owner (or root) may change an entry; a non-root user has to
// prove the old password first.  The hash is deliberately simple, see the
// comment above djb2().
'use strict';
var fs = require('fs');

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

function fail(msg) {
	process.stderr.write('passwd: ' + msg + '\n', function () { process.exit(1); });
}

function readOr(path, cb) {
	fs.readFile(path, 'utf-8', function (err, text) { cb(err ? '' : String(text)); });
}

function users(text) {
	var out = {};
	text.split('\n').forEach(function (line) {
		var f = line.split(':');
		if (f.length > 3) out[f[0]] = { uid: f[2], gid: f[3] };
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
var myUser = process.env.USER || 'browsix';
var myUid = process.env.BROWSIX_UID || '1000';
var arg = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; })[0];
var target = arg || myUser;

readOr('/etc/passwd', function (passwdText) {
	var table = users(passwdText);
	if (!table[target])
		return fail('user ' + target + ' does not exist');

	var isRoot = myUid === '0';
	if (target !== myUser && !isRoot)
		return fail('You may not change the password for ' + target);

	readOr('/etc/shadow', function (shadowText) {
		var stored = hashOf(shadowText, target);
		var needOld = stored && !isRoot;

		function setNew() {
			ask('New password: ', function (a) {
				ask('Retype new password: ', function (b) {
					if (a !== b)
						return fail('Sorry, passwords do not match');
					if (!a.length)
						return fail('password must not be empty');
					var salt = newSalt();
					var line = target + ':' + makeHash(a, salt);
					var out = [];
					var replaced = false;
					shadowText.split('\n').forEach(function (l) {
						if (!l.length) return;
						if (l.split(':')[0] === target) { out.push(line); replaced = true; }
						else out.push(l);
					});
					if (!replaced) out.push(line);
					fs.writeFile('/etc/shadow', out.join('\n') + '\n', function (e) {
						if (e)
							return fail('cannot write /etc/shadow');
						process.stderr.write('passwd: password updated successfully\n', function () {
							process.exit(0);
						});
					});
				});
			});
		}

		if (!needOld)
			return setNew();
		ask('Current password: ', function (old) {
			if (!verify(stored, old))
				return fail('Authentication failure');
			setNew();
		});
	});
});
