#!/usr/bin/env node
// cal — show a calendar.
//
//   cal [MONTH] [YEAR]    (default: this month)
//
// Two calendars: Julian up to 1752-09-02, Gregorian from 1752-09-14.  The
// reform dropped eleven days — 3 .. 13 September 1752 never happened in
// Britain and its colonies — which is the gap every `cal` since has shown.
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

var REFORM_YEAR = 1752, REFORM_MONTH = 9, REFORM_DAY = 14;

// Julian day number.  Same formula for both calendars; the Gregorian one
// adds the century correction.
function jdn(y, m, d) {
	var a = Math.floor((14 - m) / 12), yy = y + 4800 - a, mm = m + 12 * a - 3;
	var j = d + Math.floor((153 * mm + 2) / 5) + 365 * yy + Math.floor(yy / 4) - 32083;
	var gregorian = y > REFORM_YEAR ||
		(y === REFORM_YEAR && (m > REFORM_MONTH || (m === REFORM_MONTH && d >= REFORM_DAY)));
	if (gregorian) j += -Math.floor(yy / 100) + Math.floor(yy / 400) + 38;
	return j;
}

function isJulian(y, m) {
	return y < REFORM_YEAR || (y === REFORM_YEAR && m < REFORM_MONTH);
}

function daysIn(month, year) {
	var leap = isJulian(year, month) ? year % 4 === 0
		: (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
	if (month === 2) return leap ? 29 : 28;
	return [31, 0, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

var days = [];
if (year === REFORM_YEAR && month === REFORM_MONTH) {
	days.push(1, 2);
	for (var d = REFORM_DAY; d <= 30; d++) days.push(d);
} else {
	for (var n = 1; n <= daysIn(month, year); n++) days.push(n);
}

var first = (jdn(year, month, days[0]) + 1) % 7;   // 0 = Sunday
var title = MONTHS[month - 1] + ' ' + year;
var lines = [];
lines.push(title.padStart(Math.floor((20 + title.length) / 2), ' '));
lines.push('Su Mo Tu We Th Fr Sa');
var row = '   '.repeat(first);
for (var i = 0; i < days.length; i++) {
	row += String(days[i]).padStart(2, ' ') + ' ';
	if ((first + i + 1) % 7 === 0) { lines.push(row.replace(/\s+$/, '')); row = ''; }
}
if (row.trim()) lines.push(row.replace(/\s+$/, ''));
process.stdout.write(lines.join('\n') + '\n', function () { process.exit(0); });
