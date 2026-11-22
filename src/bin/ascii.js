#!/usr/bin/env node
// ascii — print the ASCII table with the traditional names.
'use strict';

var NAMES = [
	'NUL', 'SOH', 'STX', 'ETX', 'EOT', 'ENQ', 'ACK', 'BEL',
	'BS', 'HT', 'LF', 'VT', 'FF', 'CR', 'SO', 'SI',
	'DLE', 'DC1', 'DC2', 'DC3', 'DC4', 'NAK', 'SYN', 'ETB',
	'CAN', 'EM', 'SUB', 'ESC', 'FS', 'GS', 'RS', 'US',
	'SP', '!', '"', '#', '$', '%', '&', "'",
	'(', ')', '*', '+', ',', '-', '.', '/',
	'0', '1', '2', '3', '4', '5', '6', '7',
	'8', '9', ':', ';', '<', '=', '>', '?',
	'@', 'A', 'B', 'C', 'D', 'E', 'F', 'G',
	'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O',
	'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W',
	'X', 'Y', 'Z', '[', '\\', ']', '^', '_',
	'`', 'a', 'b', 'c', 'd', 'e', 'f', 'g',
	'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o',
	'p', 'q', 'r', 's', 't', 'u', 'v', 'w',
	'x', 'y', 'z', '{', '|', '}', '~', 'DEL'
];

var hex = false, decimal = false, names = [];
for (var i = 2; i < process.argv.length; i++) {
	var a = process.argv[i];
	if (a === '-h' || a === '-x') hex = true;
	else if (a === '-d') decimal = true;
	else if (a === '-t' || a === '-o') { /* accepted */ }
	else if (a.charAt(0) !== '-') names.push(a);
}

function fmt(n) {
	if (decimal) return String(n).padStart(3, '0');
	if (hex) return n.toString(16).toUpperCase().padStart(2, '0');
	return String(n).padStart(3, ' ');
}

if (names.length) {
	// print the numbers for the given mnemonics
	var bad = 0;
	names.forEach(function (n) {
		var idx = NAMES.indexOf(n.toUpperCase());
		if (idx < 0) { process.stderr.write('ascii: unknown name: ' + n + '\n'); bad = 1; return; }
		process.stdout.write(fmt(idx) + '\n');
	});
	process.exit(bad);
}

var out = 'Dec Hex Char  Dec Hex Char  Dec Hex Char  Dec Hex Char\n';
for (var row = 0; row < 32; row++) {
	var line = '';
	for (var col = 0; col < 4; col++) {
		var n = row + col * 32;
		var name = NAMES[n];
		var cell = String(n).padStart(3, ' ') + ' ' +
			n.toString(16).toUpperCase().padStart(2, '0') + ' ' +
			(name === 'SP' ? 'SP' : name.padEnd(3, ' '));
		line += cell + '  ';
	}
	out += line.replace(/\s+$/, '') + '\n';
}
// one write: a pager that quits early must not leave us blocked
process.stdout.write(out, function () { process.exit(0); });
