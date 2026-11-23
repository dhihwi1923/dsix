#!/usr/bin/env node
// cal — show a calendar.
//
//   cal [MONTH] [YEAR]    (default: this month)
'use strict';
var argv = process.argv.slice(2).filter(function (a) { return a.charAt(0) !== '-'; });
var now = new Date();
var month = now.getMonth() + 1, year = now.getFullYear();
if (argv.length === 1) year = parseInt(argv[0], 10);
else if (argv.length >= 2) { month = parseInt(argv[0], 10); year = parseInt(argv[1], 10); }
if (!(month >= 1 && month <= 12) || isNaN(year)) {
	process.stderr.write('cal: usage: cal [MONTH] [YEAR]\n');
	process.exit(1);
}

var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
	'August', 'September', 'October', 'November', 'December'];

function daysIn(month, year) {
	return new Date(year, month, 0).getDate();
}

var first = new Date(year, month - 1, 1).getDay();   // 0 = Sunday
var days = daysIn(month, year);
var title = MONTHS[month - 1] + ' ' + year;
var lines = [];
lines.push(title.padStart(Math.floor((20 + title.length) / 2), ' '));
lines.push('Su Mo Tu We Th Fr Sa');
var row = '   '.repeat(first);
for (var d = 1; d <= days; d++) {
	row += String(d).padStart(2, ' ') + ' ';
	if ((first + d) % 7 === 0) { lines.push(row.replace(/\s+$/, '')); row = ''; }
}
if (row.trim()) lines.push(row.replace(/\s+$/, ''));
process.stdout.write(lines.join('\n') + '\n', function () { process.exit(0); });
