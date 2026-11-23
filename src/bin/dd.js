#!/usr/bin/env node
// dd — copy with block size / count (text oriented).
//
//   dd [if=FILE] [of=FILE] [bs=N] [count=N] [skip=N] [conv=ucase|lcase]
'use strict';
var fs = require('fs');

var opts = { bs: 512, count: 0, skip: 0, ifile: null, ofile: null, conv: null };
process.argv.slice(2).forEach(function (a) {
	var m = /^([a-z]+)=(.*)$/.exec(a);
	if (!m) return;
	var k = m[1], v = m[2];
	if (k === 'bs' || k === 'count' || k === 'skip') opts[k] = parseInt(v, 10) || 0;
	else if (k === 'if') opts.ifile = v;
	else if (k === 'of') opts.ofile = v;
	else if (k === 'conv') opts.conv = v;
});

function handle(text) {
	var s = String(text);
	if (opts.skip) s = s.slice(opts.skip * opts.bs);
	if (opts.count) s = s.slice(0, opts.count * opts.bs);
	if (opts.conv === 'ucase') s = s.toUpperCase();
	if (opts.conv === 'lcase') s = s.toLowerCase();
	var write = function () {
		if (!opts.ofile) {
			process.stdout.write(s, function () {
				process.stderr.write(s.length + ' bytes\n');
				process.exit(0);
			});
			return;
		}
		fs.writeFile(opts.ofile, s, function (err) {
			if (err) { process.stderr.write('dd: ' + opts.ofile + ': ' + (err.code || 'I/O error') + '\n'); process.exit(1); }
			process.stderr.write(s.length + ' bytes\n');
			process.exit(0);
		});
	};
	write();
}

if (opts.ifile) {
	fs.readFile(opts.ifile, 'utf8', function (err, text) {
		if (err) { process.stderr.write('dd: ' + opts.ifile + ': ' + (err.code || 'No such file or directory') + '\n'); process.exit(1); }
		handle(text);
	});
} else {
	var chunks = [];
	process.stdin.on('data', function (c) { chunks.push(String(c)); });
	process.stdin.on('end', function () { handle(chunks.join('')); });
	process.stdin.resume();
}
