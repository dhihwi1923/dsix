#!/usr/bin/env node
// uniq — collapse adjacent duplicate lines: -c count, -d only dups, -u only uniques.
'use strict';

var fs = require('fs');
var args = process.argv.slice(2);
var count = false, onlyDup = false, onlyUniq = false, files = [];
for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (a === '-c') count = true;
	else if (a === '-d') onlyDup = true;
	else if (a === '-u') onlyUniq = true;
	else if (a.charAt(0) === '-') { process.stderr.write('uniq: invalid option "' + a + '"\n'); process.exit(2); }
	else files.push(a);
}

function run(text) {
	var lines = String(text).split('\n');
	if (lines.length && lines[lines.length - 1] === '') lines.pop();
	var out = [];
	var i = 0;
	while (i < lines.length) {
		var j = i + 1;
		while (j < lines.length && lines[j] === lines[i]) j++;
		var n = j - i;
		if ((!onlyDup && !onlyUniq) || (onlyDup && n > 1) || (onlyUniq && n === 1)) {
			out.push((count ? String(n).padStart(7) + ' ' : '') + lines[i]);
		}
		i = j;
	}
	process.stdout.write(out.length ? out.join('\n') + '\n' : '',
		function () { process.exit(0); });
}

if (!files.length) {
	var buf = '';
	process.stdin.on('data', function (c) { buf += String(c); });
	process.stdin.on('end', function () { run(buf); });
} else {
	fs.readFile(files[0], 'utf-8', function (err, text) {
		if (err) { process.stderr.write('uniq: ' + files[0] + ': No such file or directory\n'); process.exit(1); }
		run(text);
	});
}
