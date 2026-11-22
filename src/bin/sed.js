#!/usr/bin/env node
// sed — a practical subset: -n, -e, s/pat/rep/flags, p, d, q, and
// numeric / $ / /regex/ addresses with ranges.
'use strict';

var fs = require('fs');
var args = process.argv.slice(2);
var quiet = false;
var scripts = [];
var files = [];

var sawScript = false;
for (var i = 0; i < args.length; i++) {
	var a = args[i];
	if (a === '-n') { quiet = true; continue; }
	if (a === '-e') { scripts.push(args[++i]); sawScript = true; continue; }
	if (a === '-E' || a === '-r') continue;
	if (a === '-i') { process.stderr.write('sed: -i is not supported here\n'); process.exit(2); }
	if (a.charAt(0) === '-' && a.length > 1 && !sawScript) {
		// bundled short options, e.g. -ne
		var handled = true;
		for (var j = 1; j < a.length; j++) {
			if (a.charAt(j) === 'n') quiet = true;
			else if (a.charAt(j) === 'e') { scripts.push(args[++i]); sawScript = true; j = a.length; }
			else handled = false;
		}
		if (handled) continue;
		process.stderr.write('sed: invalid option "' + a + '"\n');
		process.exit(2);
	}
	if (!sawScript) { scripts.push(a); sawScript = true; }
	else files.push(a);
}
if (!scripts.length) {
	process.stderr.write('usage: sed [-n] [-e] SCRIPT [FILE...]\n');
	process.exit(1);
}

function parseAddress(addr) {
	if (!addr) return null;
	if (/^\d+$/.test(addr)) return { kind: 'line', n: +addr };
	if (addr === '$') return { kind: 'last' };
	var m = /^\/(.*)\/([iI]?)$/.exec(addr);
	if (m) return { kind: 're', re: new RegExp(m[1], m[2] ? 'i' : '') };
	return null;
}

function compile(script) {
	script = String(script).trim();
	var prog = { addr1: null, addr2: null, cmd: '', arg: '', re: null, rep: '', flags: '' };
	// leading addresses: N, /re/, $  and "addr1,addr2"
	var rest = script;
	var m = /^([0-9]+|\$|\/(?:\\.|[^\/])*\/[iI]?)(?:,([0-9]+|\$|\/(?:\\.|[^\/])*\/[iI]?))?/.exec(rest);
	if (m) {
		prog.addr1 = parseAddress(m[1]);
		if (m[2]) prog.addr2 = parseAddress(m[2]);
		rest = rest.slice(m[0].length);
	}
	rest = rest.replace(/^[\s;]+/, '');
	prog.cmd = rest.charAt(0);
	var body = rest.slice(1);

	if (prog.cmd === 's') {
		var delim = body.charAt(0);
		var parts = [];
		var cur = '';
		for (var k = 1; k < body.length; k++) {
			var ch = body.charAt(k);
			if (ch === '\\' && k + 1 < body.length) { cur += ch + body.charAt(k + 1); k++; continue; }
			if (ch === delim) { parts.push(cur); cur = ''; continue; }
			cur += ch;
		}
		parts.push(cur);
		var flags = parts[2] || '';
		prog.re = new RegExp(parts[0], flags.indexOf('g') >= 0 ? 'g' : '');
		prog.rep = parts[1] || '';
		prog.flags = flags;
	} else if (prog.cmd === 'p' || prog.cmd === 'd' || prog.cmd === 'q') {
		// no arguments
	} else if (prog.cmd === '') {
		// empty script line: ignore
	} else {
		process.stderr.write('sed: unsupported command "' + prog.cmd + '"\n');
		process.exit(2);
	}
	return prog;
}

var prog = compile(scripts.join('\n').split('\n')[0]);
var progs = scripts.join('\n').split('\n').filter(function (l) { return l.trim(); }).map(compile);

function addrMatches(addr, line, lineNo, lastLine) {
	if (!addr) return true;
	if (addr.kind === 'line') return lineNo === addr.n;
	if (addr.kind === 'last') return lineNo === lastLine;
	if (addr.kind === 're') return addr.re.test(line);
	return true;
}

function run(text) {
	var lines = String(text).split('\n');
	if (lines.length && lines[lines.length - 1] === '') lines.pop();
	var lastLine = lines.length;
	var out = [];
	var rangeActive = null;   // index of the program whose range is open

	for (var i = 0; i < lines.length; i++) {
		var line = lines[i];
		var lineNo = i + 1;
		for (var p = 0; p < progs.length; p++) {
			var pr = progs[p];
			var start = false, end = false;

			if (pr.addr2) {
				if (rangeActive === p) {
					start = true;
					end = addrMatches(pr.addr2, line, lineNo, lastLine);
				} else if (addrMatches(pr.addr1, line, lineNo, lastLine)) {
					rangeActive = p;
					start = true;
					end = addrMatches(pr.addr2, line, lineNo, lastLine);
				}
			} else {
				start = addrMatches(pr.addr1, line, lineNo, lastLine);
			}

			if (!start) continue;
			if (end) rangeActive = null;

			if (pr.cmd === 's') {
				var replaced = line.replace(pr.re, pr.rep);
				line = replaced;
				if (pr.flags.indexOf('p') >= 0) out.push(line);
			} else if (pr.cmd === 'p') {
				out.push(line);
			} else if (pr.cmd === 'd') {
				line = null;
				break;
			} else if (pr.cmd === 'q') {
				if (line !== null && !quiet) out.push(line);
				return out;
			}
		}
		if (line !== null && !quiet)
			out.push(line);
		else if (line !== null && quiet)
			; // -n: only explicit p
	}
	return out;
}

function runAndExit(text) {
	var out = run(text);
	process.stdout.write(out.length ? out.join('\n') + '\n' : '',
		function () { process.exit(0); });
}

if (!files.length) {
	var buf = '';
	process.stdin.on('data', function (c) { buf += String(c); });
	process.stdin.on('end', function () { runAndExit(buf); });
} else {
	var all = '', left = files.length, code = 0;
	files.forEach(function (f) {
		fs.readFile(f, 'utf-8', function (err, text) {
			if (err) { process.stderr.write('sed: ' + f + ': No such file or directory\n'); code = 1; }
			else all += text;
			if (--left === 0) {
				var out = run(all);
				process.stdout.write(out.length ? out.join('\n') + '\n' : '',
					function () { process.exit(code); });
			}
		});
	});
}
