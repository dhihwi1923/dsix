#!/usr/bin/env node
// stty — report or change terminal modes.
//
// The modes live in the kernel's tty device and are exposed through
// /proc/tty/* (see src/kernel/procfs.ts); real ioctl(2) is a stub in
// the bundled process runtime, so this is the interim ABI.

'use strict';

var fs = require('fs');

var CTRL = '/proc/tty/';

// browser-node has no synchronous fs API: read asynchronously and
// hand the values to a callback.
function readField(name, cb) {
	fs.readFile(CTRL + name, 'utf-8', function (err, text) {
		cb(err ? null : String(text).trim());
	});
}

function readFields(names, cb) {
	var out = {};
	var left = names.length;
	names.forEach(function (n) {
		readField(n, function (v) {
			out[n] = v;
			if (--left === 0) cb(out);
		});
	});
}

function show(cb) {
	readFields(['echo', 'icanon', 'isig', 'size'], function (f) {
		if (f.echo === null && f.size === null) {
			process.stderr.write('stty: terminal control is unavailable\n');
			process.exit(1);
			return;
		}
		var size = (f.size || '').split(' ');
		process.stdout.write(
			'speed 38400 baud; rows ' + size[0] + '; columns ' + size[1] + ';\n' +
			(f.icanon === '1' ? 'icanon ' : '-icanon ') +
			(f.isig === '1' ? 'isig ' : '-isig ') +
			(f.echo === '1' ? 'echo ' : '-echo ') + '\n');
		if (cb) cb();
	});
}

function setField(name, on, cb) {
	fs.writeFile(CTRL + name, on ? '1' : '0', function (err) {
		if (err) {
			process.stderr.write('stty: cannot set ' + name + '\n');
			process.exit(1);
		}
		cb();
	});
}

function main() {
	var args = process.argv.slice(2);

	if (!args.length) {
		show(function () { process.exit(0); });
		return;
	}

	// apply settings in order
	var i = 0;
	function next() {
		if (i >= args.length) {
			process.exit(0);
			return;
		}
		var a = args[i++];
		switch (a) {
		case '-a': case 'all': case '-g':
			return show(next);
		case 'size':
			return readField('size', function (v) {
				process.stdout.write((v === null ? 'unknown' : v) + '\n');
				next();
			});
		case 'echo':
			return setField('echo', true, next);
		case '-echo':
			return setField('echo', false, next);
		case 'icanon':
			return setField('icanon', true, next);
		case '-icanon':
			return setField('icanon', false, next);
		case 'isig':
			return setField('isig', true, next);
		case '-isig':
			return setField('isig', false, next);
		case 'raw': case 'cbreak':
			// no line buffering, no echo, no signal keys
			return setField('icanon', false, function () {
				setField('echo', false, function () {
					setField('isig', false, next);
				});
			});
		case 'cooked': case 'sane':
			return setField('icanon', true, function () {
				setField('echo', true, function () {
					setField('isig', true, next);
				});
			});
		default:
			process.stderr.write('stty: unknown option "' + a + '"\n');
			process.exit(1);
		}
	}
	next();
}

main();
