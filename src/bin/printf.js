#!/usr/bin/env node
// printf — format and print data (the shell builtin, as a program).
'use strict';

var argv = process.argv.slice(2);
var fmt = argv.shift();
if (fmt === undefined) {
	process.stderr.write('usage: printf FORMAT [ARGUMENT...]\n');
	process.exit(1);
}

function unescape(s) {
	return String(s).replace(/\\([0-7]{1,3}|x[0-9a-fA-F]{1,2}|.)/g, function (m, e) {
		if (/^[0-7]+$/.test(e)) return String.fromCharCode(parseInt(e, 8));
		if (e[0] === 'x') return String.fromCharCode(parseInt(e.slice(1), 16));
		switch (e) {
		case 'n': return '\n';
		case 't': return '\t';
		case 'r': return '\r';
		case 'b': return '\b';
		case 'f': return '\f';
		case 'v': return '\v';
		case 'a': return '\x07';
		case '\\': return '\\';
		default: return e;
		}
	});
}

var out = '';
var args = argv.slice();
var iterations = 0;
do {
	var used = 0;
	for (var i = 0; i < fmt.length; i++) {
		var c = fmt[i];
		if (c === '\\') {
			var m = /^\\([0-7]{1,3}|x[0-9a-fA-F]{1,2}|.)/.exec(fmt.slice(i));
			if (m) { out += unescape(m[0]); i += m[0].length - 1; }
			else out += c;
			continue;
		}
		if (c !== '%') { out += c; continue; }
		var mm = /^%([-+ 0#]*)(\d+)?(?:\.(\d+))?([diouxXeEfgGscb%])/.exec(fmt.slice(i));
		if (!mm) { out += c; continue; }
		i += mm[0].length - 1;
		var conv = mm[4];
		if (conv === '%') { out += '%'; continue; }
		var val = args[used++];
		used = used; // keep index
		if (val === undefined) val = conv === 's' || conv === 'b' || conv === 'c' ? '' : '0';
		if (conv === 's') {
			var sv = unescape(val);
			if (mm[3]) sv = sv.slice(0, parseInt(mm[3], 10));
			if (mm[2]) sv = pad(sv, parseInt(mm[2], 10), mm[1]);
			out += sv;
		} else if (conv === 'b') {
			out += unescape(val);
		} else if (conv === 'c') {
			out += String(val).charAt(0);
		} else {
			var n = parseInt(val, 10);
			if (isNaN(n)) n = 0;
			var s;
			if (conv === 'd' || conv === 'i') s = String(n);
			else if (conv === 'o') s = (n >>> 0).toString(8);
			else if (conv === 'x') s = (n >>> 0).toString(16);
			else if (conv === 'X') s = (n >>> 0).toString(16).toUpperCase();
			else if (conv === 'u') s = String(n >>> 0);
			else if (conv === 'f' || conv === 'F') s = n.toFixed(mm[3] === undefined ? 6 : parseInt(mm[3], 10));
			else if (conv === 'e' || conv === 'E') { s = n.toExponential(mm[3] === undefined ? 6 : parseInt(mm[3], 10)); if (conv === 'E') s = s.toUpperCase(); }
			else s = String(n);
			if (mm[2]) s = pad(s, parseInt(mm[2], 10), mm[1]);
			out += s;
		}
	}
	// drop the arguments consumed in this pass
	args = args.slice(used);
	iterations++;
} while (args.length && iterations < 10000);

function pad(s, width, flags) {
	flags = flags || '';
	while (s.length < width) {
		if (flags.indexOf('-') >= 0) s += ' ';
		else if (flags.indexOf('0') >= 0) {
			if (s[0] === '-') s = '-' + s.slice(1).padStart(width - 1, '0');
			else s = s.padStart(width, '0');
		} else s = ' ' + s;
	}
	return s;
}

process.stdout.write(out, function () { process.exit(0); });
