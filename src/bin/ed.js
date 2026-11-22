#!/usr/bin/env node
// ed — the standard line editor (a practical subset).
//
//   addresses   . $ N /re/ ?re/ +N -N ,  ;  ranges a,b
//   commands    a i c d p n l = j m t u
//               s/re/repl/[g]   g/re/cmd   v/re/cmd
//               w [file]  wq  r file  e file  f [name]  q  q!  P
//   options     -p STRING (prompt), -s (quiet), - (stdin)
'use strict';
var fs = require('fs');

var promptStr = null;
var quiet = false;
var fileArg = null;
var argv = process.argv.slice(2);
for (var ai = 0; ai < argv.length; ai++) {
	var a = argv[ai];
	if (a === '-p') promptStr = argv[++ai];
	else if (a === '-s') quiet = true;
	else if (a === '-') { /* stdin, nothing to do */ }
	else if (a.charAt(0) !== '-') fileArg = a;
}

var lines = [];
var cur = 0;                       // current line, 1-based; 0 = before first
var dirty = false;
var undoStack = [];
var lastPattern = '';
var lastSub = null;                // {re, repl}
var collecting = null;             // {kind, at} while reading a/i/c input

function fail() {
	process.stdout.write('?\n');
}
function pushUndo() {
	undoStack.push({ lines: lines.slice(), cur: cur, dirty: dirty });
	if (undoStack.length > 100) undoStack.shift();
}
function clamp(n) {
	if (n < 0) return 0;
	if (n > lines.length) return lines.length;
	return n;
}

// ---- addresses ---------------------------------------------------------
// Parse one address token; returns a line number or null.
function address(tok, base) {
	if (tok === '') tok = '.';
	var i = 0;
	var n = base === undefined ? cur : base;
	while (i < tok.length) {
		var c = tok[i];
		if (c === '.') { n = cur; i++; }
		else if (c === '$') { n = lines.length; i++; }
		else if (c >= '0' && c <= '9') {
			var num = 0;
			while (i < tok.length && tok[i] >= '0' && tok[i] <= '9') num = num * 10 + (tok[i++] - '0');
			n = num;
		} else if (c === '/' || c === '?') {
			var end = i + 1;
			var pat = '';
			while (end < tok.length && tok[end] !== c) pat += tok[end++];
			if (end < tok.length) end++;
			if (pat) lastPattern = pat;
			var re;
			try { re = new RegExp(lastPattern); } catch (e) { return null; }
			var step = c === '/' ? 1 : -1;
			var from = n + step;
			var found = 0;
			for (var k = from; k >= 1 && k <= lines.length; k += step)
				if (re.test(lines[k - 1])) { found = k; break; }
			if (!found) {
				// wrap around, like real ed
				for (var k2 = c === '/' ? 1 : lines.length; k2 >= 1 && k2 <= lines.length; k2 += step)
					if (re.test(lines[k2 - 1])) { found = k2; break; }
			}
			if (!found) return null;
			n = found;
			i = end;
		} else if (c === '+' || c === '-') {
			i++;
			var off = 0, any = false;
			while (i < tok.length && tok[i] >= '0' && tok[i] <= '9') { off = off * 10 + (tok[i++] - '0'); any = true; }
			if (!any) off = 1;
			n += c === '+' ? off : -off;
		} else break;
	}
	return clamp(n);
}

// Parse "a,b", "a", "" (current), ";" separated forms.
function parseRange(text) {
	if (text === '') return { a: cur, b: cur };
	var parts = [];
	var depth = 0, curPart = '';
	for (var i = 0; i < text.length; i++) {
		var c = text[i];
		if (c === '/' || c === '?') depth = depth ? 0 : 1;
		if (c === ',' && !depth) { parts.push(curPart); curPart = ''; continue; }
		curPart += c;
	}
	parts.push(curPart);
	if (parts.length > 2) return null;
	var a = address(parts[0], cur);
	if (a === null) return null;
	var b = parts.length === 2 ? address(parts[1], a) : a;
	if (b === null) return null;
	return { a: Math.min(a, b), b: Math.max(a, b) };
}

// ---- output ------------------------------------------------------------
function printRange(r, numbered) {
	var out = '';
	for (var i = r.a; i <= r.b; i++) {
		if (i < 1 || i > lines.length) continue;
		out += (numbered ? i + '\t' : '') + lines[i - 1] + '\n';
	}
	if (out) process.stdout.write(out);
	if (r.b <= lines.length) cur = r.b;
}

// ---- substitution ------------------------------------------------------
function doSubstitute(r, res, repl, global) {
	var count = 0;
	for (var i = r.a; i <= r.b && i <= lines.length; i++) {
		if (i < 1) continue;
		var before = lines[i - 1];
		var after = before.replace(global ? new RegExp(res, 'g') : new RegExp(res), function () {
			count++;
			var groups = arguments;
			var out = '';
			for (var j = 0; j < repl.length; j++) {
				var c = repl[j];
				if (c === '\\' && j + 1 < repl.length) {
					var d = repl[++j];
					if (d >= '0' && d <= '9') out += groups[parseInt(d, 10)] === undefined ? '' : groups[parseInt(d, 10)];
					else out += d;
				} else if (c === '&') out += groups[0];
				else out += c;
			}
			return out;
		});
		if (after !== before) {
			lines[i - 1] = after;
			dirty = true;
			if (!global) break;
		}
	}
	if (!count) return fail();
	cur = Math.min(r.b, lines.length);
	if (r.a === r.b) process.stdout.write(lines[r.a - 1] + '\n');
}

// ---- command execution -------------------------------------------------
function execute(raw) {
	var text = raw.replace(/\s+$/, '');
	if (text === '') { cur = clamp(cur + 1); return; }

	var m = /^([0-9.$+\-,;\/?]*)?([a-zA-Z=]?)(.*)$/.exec(text);
	var addrText = m[1] || '';
	var cmd = m[2] || '';
	var rest = m[3] || '';

	if (cmd === '') {
		if (!addrText) { cur = clamp(cur + 1); return; }
		var r0 = parseRange(addrText);
		if (!r0) return fail();
		cur = r0.b;
		printRange(r0, false);
		return;
	}
	if (cmd === '=') {
		var rr = parseRange(addrText);
		if (!rr) return fail();
		process.stdout.write(rr.b + '\n');
		return;
	}
	var r = parseRange(addrText);
	if (!r) return fail();

	switch (cmd) {
	case 'p': printRange(r, false); break;
	case 'n': printRange(r, true); break;
	case 'l':
		for (var i = r.a; i <= r.b && i <= lines.length; i++)
			process.stdout.write(lines[i - 1].replace(/\\/g, '\\\\').replace(/\t/g, '\\t') + '$\n');
		cur = Math.min(r.b, lines.length);
		break;
	case 'd':
		if (r.a < 1 || r.b > lines.length) return fail();
		pushUndo();
		lines.splice(r.a - 1, r.b - r.a + 1);
		cur = clamp(r.a);
		dirty = true;
		break;
	case 'a': case 'i': case 'c':
		pushUndo();
		collecting = { kind: cmd, at: cmd === 'a' ? r.b : r.a, buf: [] };
		break;
	case 'j':
		if (r.a < 1 || r.b > lines.length) return fail();
		pushUndo();
		var joined = lines.slice(r.a - 1, r.b).join('');
		lines.splice(r.a - 1, r.b - r.a + 1, joined);
		cur = r.a;
		dirty = true;
		break;
	case 'm': case 't': {
		var dest = address(rest.trim(), cur);
		if (dest === null || r.a < 1 || r.b > lines.length) return fail();
		pushUndo();
		var block = lines.splice(r.a - 1, r.b - r.a + 1);
		var at = dest;
		if (dest >= r.a) at = dest - (r.b - r.a + 1);
		if (at < 0) at = 0;
		lines.splice.apply(lines, [at, 0].concat(block));
		cur = at + block.length;
		dirty = true;
		break;
	}
	case 'u': {
		var st = undoStack.pop();
		if (!st) return fail();
		lines = st.lines; cur = st.cur; dirty = st.dirty;
		break;
	}
	case 's': {
		var pat, repl, flags = '';
		if (rest === '') {
			if (!lastSub) return fail();
			pat = lastSub.re; repl = lastSub.repl; flags = lastSub.flags;
		} else {
			var delim = rest[0];
			var parts = [];
			var buf = '';
			for (var k = 1; k < rest.length; k++) {
				var ch = rest[k];
				if (ch === '\\' && k + 1 < rest.length) { buf += ch + rest[++k]; continue; }
				if (ch === delim) { parts.push(buf); buf = ''; continue; }
				buf += ch;
			}
			parts.push(buf);
			pat = parts[0];
			repl = parts[1] === undefined ? '' : parts[1];
			flags = parts[2] || '';
			lastSub = { re: pat, repl: repl, flags: flags };
		}
		if (r.a < 1 || r.b > lines.length) return fail();
		pushUndo();
		doSubstitute(r, pat, repl, flags.indexOf('g') >= 0);
		break;
	}
	case 'g': case 'v': {
		var gd = rest[0];
		var end = rest.indexOf(gd, 1);
		if (end < 0) return fail();
		var re = new RegExp(rest.slice(1, end));
		var sub = rest.slice(end + 1) || 'p';
		var hits = [];
		for (var q = r.a; q <= r.b && q <= lines.length; q++)
			if (re.test(lines[q - 1]) === (cmd === 'g')) hits.push(q);
		for (var h = 0; h < hits.length; h++) {
			// line numbers shift when the sub-command deletes; recompute
			cur = hits[h];
			execute(sub);
			if (sub.charAt(0) === 'd') {
				for (var h2 = h + 1; h2 < hits.length; h2++) hits[h2]--;
			}
		}
		break;
	}
	case 'w': {
		var target = rest.trim() || fileArg;
		if (!target) return fail();
		var text = lines.length ? lines.join('\n') + '\n' : '';
		fs.writeFile(target, text, function (err) {
			if (err) return process.stderr.write('ed: ' + target + ': ' + (err.code || err.message) + '\n');
			fileArg = target;
			dirty = false;
			process.stdout.write(text.length + '\n');
			prompt();
		});
		break;
	}
	case 'q':
		if (dirty && rest.indexOf('!') < 0) return fail();
		process.exit(0);
		break;
	case 'r': {
		var rt = rest.trim() || fileArg;
		if (!rt) return fail();
		fs.readFile(rt, 'utf8', function (err, text) {
			if (err) return process.stderr.write('ed: ' + rt + ': ' + (err.code || err.message) + '\n');
			var add = String(text).split('\n');
			if (add.length && add[add.length - 1] === '') add.pop();
			lines.splice.apply(lines, [r.b, 0].concat(add));
			cur = r.b + add.length;
			dirty = true;
			process.stdout.write(lines.length + '\n');
			prompt();
		});
		break;
	}
	case 'e': {
		var et = rest.trim() || fileArg;
		if (!et) return fail();
		fs.readFile(et, 'utf8', function (err, text) {
			if (err) return process.stderr.write('ed: ' + et + ': ' + (err.code || err.message) + '\n');
			lines = String(text).split('\n');
			if (lines.length && lines[lines.length - 1] === '') lines.pop();
			fileArg = et;
			cur = lines.length;
			dirty = false;
			process.stdout.write(lines.length + '\n');
			prompt();
		});
		break;
	}
	case 'f':
		if (rest.trim()) fileArg = rest.trim();
		process.stdout.write((fileArg || '(no file)') + '\n');
		break;
	case 'P':
		promptStr = rest || null;
		break;
	default:
		fail();
	}
}

// ---- the a/i/c collector -----------------------------------------------
function collect(line) {
	if (line !== '.') {
		collecting.buf.push(line);
		return;
	}
	var op = collecting;
	collecting = null;
	var from = op.kind === 'a' ? op.at : op.at - 1;
	if (op.kind === 'c') {
		lines.splice(from, 1);
	} else if (op.kind === 'i') {
		from = op.at - 1;
		if (from < 0) from = 0;
	}
	lines.splice.apply(lines, [from, 0].concat(op.buf));
	cur = from + op.buf.length;
	if (!op.buf.length && op.kind === 'c' && cur > 0) cur = clamp(from);
	dirty = true;
	if (op.buf.length) printRange({ a: from + 1, b: cur }, false);
}

// ---- input -------------------------------------------------------------
function prompt() {
	if (promptStr !== null && collecting === null) process.stdout.write(promptStr);
}

var pending = '';
function feed(chunk) {
	pending += String(chunk);
	var idx;
	while ((idx = pending.indexOf('\n')) >= 0) {
		var line = pending.slice(0, idx);
		pending = pending.slice(idx + 1);
		if (collecting) collect(line);
		else execute(line);
		if (!collecting) prompt();
	}
}

if (!quiet) process.stderr.write('ed 1.0 (Browsix)\n');

function start() {
	process.stdin.on('data', feed);
	process.stdin.resume();
	prompt();
}

if (fileArg) {
	fs.readFile(fileArg, 'utf8', function (err, text) {
		if (!err) {
			lines = String(text).split('\n');
			if (lines.length && lines[lines.length - 1] === '') lines.pop();
			cur = lines.length;
			process.stdout.write(lines.length + '\n');
		} else if (!quiet) {
			process.stderr.write('ed: ' + fileArg + ': ' + (err.code || err.message) + '\n');
		}
		start();
	});
} else {
	start();
}
