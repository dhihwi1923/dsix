#!/usr/bin/env node
// find — walk a directory tree.
//
//   find [PATH...] [-name PAT] [-iname PAT] [-type f|d|l] [-maxdepth N]
//        [-mindepth N] [-size N[c|k]] [-newer FILE] [-print] [-print0]
//        [-exec CMD {} ;] [-empty]
'use strict';
var fs = require('fs');

var paths = [], tests = [], action = { print: true }, execCmd = null;
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-name') tests.push({ k: 'name', v: argv[++i] });
	else if (a === '-iname') tests.push({ k: 'iname', v: argv[++i] });
	else if (a === '-type') tests.push({ k: 'type', v: argv[++i] });
	else if (a === '-maxdepth') tests.push({ k: 'maxdepth', v: parseInt(argv[++i], 10) });
	else if (a === '-mindepth') tests.push({ k: 'mindepth', v: parseInt(argv[++i], 10) });
	else if (a === '-size') tests.push({ k: 'size', v: argv[++i] });
	else if (a === '-newer') tests.push({ k: 'newer', v: argv[++i] });
	else if (a === '-empty') tests.push({ k: 'empty', v: 1 });
	else if (a === '-print') action.print = true;
	else if (a === '-print0') action.print0 = true;
	else if (a === '-exec') {
		execCmd = [];
		while (++i < argv.length && argv[i] !== ';' && argv[i] !== '\\;') execCmd.push(argv[i]);
		action.print = false;
	} else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: find [PATH...] [-name PAT] [-type f|d|l] [-maxdepth N] [-print] [-exec CMD {} \\;]\n');
		process.exit(0);
	} else if (a.charAt(0) === '-') {
		process.stderr.write('find: unknown option ' + a + '\n');
		process.exit(1);
	} else paths.push(a);
}
if (!paths.length) paths = ['.'];

function globToRe(pat, insensitive) {
	var re = '^';
	for (var i = 0; i < pat.length; i++) {
		var c = pat[i];
		if (c === '*') re += '[^/]*';
		else if (c === '?') re += '[^/]';
		else if (c === '[') {
			var j = pat.indexOf(']', i);
			if (j < 0) re += '\\[';
			else { re += pat.slice(i, j + 1); i = j; }
		} else re += c.replace(/[.+^${}()|\\]/g, '\\$&');
	}
	return new RegExp(re + '$', insensitive ? 'i' : '');
}

function typeOf(st) {
	if (st.isDirectory()) return 'd';
	if (st.isSymbolicLink && st.isSymbolicLink()) return 'l';
	if (st.isFile()) return 'f';
	return '?';
}

function sizeMatch(st, spec) {
	var m = /^([0-9]+)([ck]?)$/.exec(spec);
	if (!m) return true;
	var want = parseInt(m[1], 10), unit = m[2];
	if (unit === 'k') want *= 1024;
	if (unit === 'c') want *= 1;
	return st.size === want;
}

var newerTime = 0;
function begin() {
	var pending = tests.filter(function (t) { return t.k === 'newer'; });
	if (!pending.length) return walkAll();
	fs.stat(pending[0].v, function (err, st) {
		newerTime = err ? 0 : st.mtime.getTime();
		walkAll();
	});
}

function passes(path, name, st, depth) {
	for (var i = 0; i < tests.length; i++) {
		var t = tests[i];
		if (t.k === 'name' && !globToRe(t.v).test(name)) return false;
		if (t.k === 'iname' && !globToRe(t.v, true).test(name)) return false;
		if (t.k === 'type' && typeOf(st) !== t.v) return false;
		if (t.k === 'maxdepth' && depth > t.v) return false;
		if (t.k === 'mindepth' && depth < t.v) return false;
		if (t.k === 'size' && !sizeMatch(st, t.v)) return false;
		if (t.k === 'newer' && !(st.mtime.getTime() > newerTime)) return false;
		if (t.k === 'empty' && st.size !== 0 && !st.isDirectory()) return false;
	}
	return true;
}

function maxdepth() {
	var d = Infinity;
	tests.forEach(function (t) { if (t.k === 'maxdepth') d = t.v; });
	return d;
}

function emit(path) {
	if (execCmd) {
		var cmd = execCmd.map(function (p) { return p === '{}' ? path : p; });
		var cp = require('child_process');
		var child = cp.spawn(cmd[0], cmd.slice(1), { stdio: [0, 1, 2] });
		child.on('exit', function (code) { if (code !== 0) process.exitCode = 1; });
		return;
	}
	process.stdout.write(path + (action.print0 ? '\0' : '\n'));
}

function walk(path, depth, done) {
	fs.stat(path, function (err, st) {
		if (err) {
			process.stderr.write("find: '" + path + "': " + (err.code || 'No such file or directory') + '\n');
			process.exitCode = 1;
			return done();
		}
		var base = path.replace(/\/+$/, '').split('/').pop() || path;
		if (passes(path, base, st, depth)) emit(path);
		if (!st.isDirectory() || depth >= maxdepth()) return done();
		fs.readdir(path, function (e2, names) {
			if (e2) return done();
			var i = 0;
			(function next() {
				while (i < names.length) {
					var n = names[i++];
					if (n === '.' || n === '..') continue;
					return walk((path === '/' ? '' : path) + '/' + n, depth + 1, next);
				}
				done();
			})();
		});
	});
}

function walkAll() {
	var i = 0;
	(function next() {
		if (i >= paths.length) return process.exit(process.exitCode || 0);
		walk(paths[i++], 0, next);
	})();
}

begin();
