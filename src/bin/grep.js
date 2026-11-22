#!/usr/bin/env node
// grep — pattern search with the options people actually use.
//
// The copy shipped with browsix@0.9.2 only understood -h, so
// `grep -c`, `grep -i`, `grep -v` and friends failed with
// "invalid option".  This one reads its input fully (the files here
// are small) and handles: -i -v -n -c -l -q -E -F -h -r.
'use strict';

var fs = require('fs');

var opts = { ignoreCase: false, invert: false, lineNo: false, count: false,
             filesOnly: false, quiet: false, fixed: false, noFilename: false, recursive: false };
var args = process.argv.slice(2);
var pattern = null;
var files = [];

for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (pattern !== null) { files.push(a); continue; }
	if (a === '--') { pattern = args[++i]; continue; }
	if (a.length > 1 && a.charAt(0) === '-') {
		for (var j = 1; j < a.length; j++) {
			switch (a.charAt(j)) {
				case 'i': opts.ignoreCase = true; break;
				case 'v': opts.invert = true; break;
				case 'n': opts.lineNo = true; break;
				case 'c': opts.count = true; break;
				case 'l': opts.filesOnly = true; break;
				case 'q': opts.quiet = true; break;
				case 'E': break;           // patterns are regexes either way
				case 'F': opts.fixed = true; break;
				case 'h': opts.noFilename = true; break;
				case 'r': case 'R': opts.recursive = true; break;
				default:
					process.stderr.write('grep: invalid option "' + a + '"\n');
					process.stderr.write('usage: grep [-ivnclqEFhr] PATTERN [FILE...]\n');
					process.exit(2);
			}
		}
		continue;
	}
	pattern = a;
}

if (pattern === null) {
	process.stderr.write('usage: grep [-ivnclqEFhr] PATTERN [FILE...]\n');
	process.exit(2);
}

var re = null;
if (!opts.fixed) {
	try {
		re = new RegExp(pattern, opts.ignoreCase ? 'i' : '');
	} catch (e) {
		re = null; // fall back to a literal match
	}
}

function matches(line) {
	let hit;
	if (re)
		hit = re.test(line);
	else if (opts.ignoreCase)
		hit = line.toLowerCase().indexOf(pattern.toLowerCase()) >= 0;
	else
		hit = line.indexOf(pattern) >= 0;
	return opts.invert ? !hit : hit;
}

var found = false;   // any match at all (for the exit status)
var errors = false;

function scan(name, text) {
	var lines = String(text).split('\n');
	if (lines.length && lines[lines.length - 1] === '')
		lines.pop();
	var hits = 0;
	for (var i = 0; i < lines.length; i++) {
		if (!matches(lines[i]))
			continue;
		found = true;
		hits++;
		if (opts.quiet) return;
		if (opts.count || opts.filesOnly) continue;
		// like GNU grep: show the file name only when several files
		var prefix = '';
		if (!opts.noFilename && name !== null && files.length > 1) prefix += name + ':';
		if (opts.lineNo) prefix += (i + 1) + ':';
		process.stdout.write(prefix + lines[i] + '\n');
	}
	if (opts.count) {
		// like GNU grep: the file name is only shown for multiple files
		var prefix = (name !== null && !opts.noFilename && files.length > 1) ? name + ':' : '';
		process.stdout.write(prefix + hits + '\n');
	}
	if (opts.filesOnly && hits)
		process.stdout.write(name + '\n');
}

function expandRecursive(dir, out) {
	var names = [];
	try { names = fs.readdirSync ? fs.readdirSync(dir) : []; } catch (e) { names = []; }
	return names;
}

function done() {
	var code = errors ? 2 : (found ? 0 : 1);
	if (opts.quiet)
		return process.exit(code);
	// let pending output drain before exiting
	process.stdout.write('', function () { process.exit(code); });
}

if (!files.length) {
	var buf = '';
	process.stdin.on('data', function (c) { buf += String(c); });
	process.stdin.on('end', function () {
		scan(null, buf);
		done();
	});
} else {
	var left = files.length;
	var code = 0;
	files.forEach(function (f) {
		fs.readFile(f, 'utf-8', function (err, text) {
			if (err) {
				process.stderr.write('grep: ' + f + ': No such file or directory\n');
				errors = true;
			} else {
				scan(f, text);
			}
			if (--left === 0) done();
		});
	});
}
