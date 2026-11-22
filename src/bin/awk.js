#!/usr/bin/env node
// awk — a practical subset of the POSIX awk language.
//
// Supported: pattern { action }, BEGIN/END, fields ($0..$NF, $expr),
// NR NF FNR FS OFS ORS RS FILENAME, user variables and arrays, arithmetic,
// comparison, && || !, ~ !~, string concatenation, if/else, while, for,
// for-in, break/continue/next/exit, print/printf, and the builtins
// length substr index split sub gsub match toupper tolower sprintf int
// sqrt sin cos exp log rand srand.
//
// Not supported: user-defined functions, getline, dynamic regex built from
// variables in match position (a literal works fine), printf '*' width.
'use strict';
var fs = require('fs');

var ARGV_AWK = process.argv.slice(2);

// ---- lexer -------------------------------------------------------------
function lex(src) {
	var toks = [];
	var i = 0, n = src.length;
	var isName = function (c) { return /[A-Za-z_]/.test(c); };
	var isDigit = function (c) { return /[0-9]/.test(c); };
	while (i < n) {
		var c = src[i];
		if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
		if (c === '\n') { toks.push({ t: 'nl' }); i++; continue; }
		if (c === '#') { while (i < n && src[i] !== '\n') i++; continue; }
		if (c === '"') {
			var s = '';
			i++;
			while (i < n && src[i] !== '"') {
				if (src[i] === '\\') {
					i++;
					var e = src[i];
					s += e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r'
						: e === '\\' ? '\\' : e === '"' ? '"' : e;
					i++;
				} else s += src[i++];
			}
			i++;
			toks.push({ t: 'str', v: s });
			continue;
		}
		if (isDigit(c) || (c === '.' && isDigit(src[i + 1]))) {
			var num = '';
			while (i < n && /[0-9.eE+-]/.test(src[i])) {
				if ((src[i] === '+' || src[i] === '-') && !/[eE]/.test(num[num.length - 1])) break;
				num += src[i++];
			}
			toks.push({ t: 'num', v: parseFloat(num) });
			continue;
		}
		if (isName(c)) {
			var name = '';
			while (i < n && /[A-Za-z0-9_]/.test(src[i])) name += src[i++];
			toks.push({ t: 'name', v: name });
			continue;
		}
		// regex literal at expression position
		if (c === '/' ) {
			var prev = toks.length ? toks[toks.length - 1] : null;
			var exprStart = !prev || prev.t === 'op' || prev.t === 'nl' || prev.t === 'lbrace' || prev.t === 'lbracket' || prev.t === 'lparen' ||
				prev.t === 'comma' || (prev.t === 'name' && /^(print|if|while|for|return|in)$/.test(prev.v));
			if (exprStart) {
				var re = '';
				i++;
				while (i < n && src[i] !== '/') {
					if (src[i] === '\\') { re += src[i++]; re += src[i++]; continue; }
					re += src[i++];
				}
				i++;
				toks.push({ t: 'regex', v: re });
				continue;
			}
		}
		var two = src.substr(i, 2);
		if (two === '==' || two === '!=' || two === '<=' || two === '>=' ||
		    two === '&&' || two === '||' || two === '~' || two === '!~' ||
		    two === '++' || two === '--' || two === '+=' || two === '-=' ||
		    two === '*=' || two === '/=' || two === '^=') {
			if (two === '!~') { toks.push({ t: 'op', v: '!~' }); i += 2; continue; }
			toks.push({ t: 'op', v: two }); i += 2; continue;
		}
		if ('{}()[];,'.indexOf(c) >= 0) {
			var kinds = { '{': 'lbrace', '}': 'rbrace', '(': 'lparen', ')': 'rparen', '[': 'lbracket', ']': 'rbracket', ';': 'semi', ',': 'comma' };
			toks.push({ t: kinds[c] });
			i++;
			continue;
		}
		if ('+-*/%^<>!~=?:$|'.indexOf(c) >= 0) {
			if (c === '|') { // getline pipe: unsupported, treat as op
				toks.push({ t: 'op', v: '|' }); i++; continue;
			}
			toks.push({ t: 'op', v: c }); i++; continue;
		}
		throw new Error('awk: unexpected character: ' + c);
	}
	toks.push({ t: 'eof' });
	return toks;
}

// ---- parser ------------------------------------------------------------
function parseProgram(src) {
	var toks = lex(src);
	var p = 0;
	function peek() { return toks[p]; }
	function next() { return toks[p++]; }
	function expect(t) { if (toks[p].t !== t) throw new Error('awk: expected ' + t + ' near ' + JSON.stringify(toks[p].v || toks[p].t)); return toks[p++]; }
	function accept(t) { if (toks[p].t === t) { p++; return true; } return false; }
	function acceptOp(v) { if (toks[p].t === 'op' && toks[p].v === v) { p++; return true; } return false; }
	function acceptName(v) { if (toks[p].t === 'name' && toks[p].v === v) { p++; return true; } return false; }

	function skipNl() { while (toks[p].t === 'nl' || toks[p].t === 'semi') p++; }

	function parseExpr() { return parseAssign(); }
function parseAssign() {
	var l = parseTernary();
	if (toks[p].t === 'op' && /^(=|\+=|-=|\*=|\/=|\^=)$/.test(toks[p].v)) {
		var op = toks[p++].v;
		var r = parseAssign();
		return { k: 'assign', op: op, target: l, value: r };
	}
	return l;
}
	function parseTernary() {
		var c = parseOr();
		if (acceptOp('?')) {
			var a = parseExpr();
			expect('op'); // ':'
			var b = parseExpr();
			return { k: 'cond', c: c, a: a, b: b };
		}
		return c;
	}
	function parseOr() {
		var l = parseAnd();
		while (acceptOp('||')) l = { k: 'or', l: l, r: parseAnd() };
		return l;
	}
	function parseAnd() {
		var l = parseIn();
		while (acceptOp('&&')) l = { k: 'and', l: l, r: parseIn() };
		return l;
	}
	function parseIn() {
		var l = parseMatch();
		while (toks[p].t === 'name' && toks[p].v === 'in') {
			p++;
			l = { k: 'in', l: l, r: parsePrimary() };
		}
		return l;
	}
	function parseMatch() {
		var l = parseRel();
		while (toks[p].t === 'op' && (toks[p].v === '~' || toks[p].v === '!~')) {
			var op = toks[p++].v;
			l = { k: 'match', l: l, r: parseRel(), neg: op === '!~' };
		}
		return l;
	}
	function parseRel() {
		var l = parseConcat();
		while (toks[p].t === 'op' && /^(==|!=|<=|>=|<|>)$/.test(toks[p].v)) {
			var op = toks[p++].v;
			l = { k: 'bin', op: op, l: l, r: parseConcat() };
		}
		return l;
	}
	function startsExpr(t) {
		return t.t === 'num' || t.t === 'str' || t.t === 'name' || t.t === 'regex' ||
			t.t === 'lparen' || (t.t === 'op' && (t.v === '!' || t.v === '-' || t.v === '+' || t.v === '$'));
	}
	function parseConcat() {
		var l = parseAdd();
		while (startsExpr(peek())) l = { k: 'concat', l: l, r: parseAdd() };
		return l;
	}
	function parseAdd() {
		var l = parseMul();
		while (toks[p].t === 'op' && (toks[p].v === '+' || toks[p].v === '-'))
			l = { k: 'bin', op: toks[p++].v, l: l, r: parseMul() };
		return l;
	}
	function parseMul() {
		var l = parseUnary();
		while (toks[p].t === 'op' && (toks[p].v === '*' || toks[p].v === '/' || toks[p].v === '%'))
			l = { k: 'bin', op: toks[p++].v, l: l, r: parseUnary() };
		return l;
	}
	function parseUnary() {
		if (acceptOp('!')) return { k: 'not', e: parseUnary() };
		if (acceptOp('-')) return { k: 'neg', e: parseUnary() };
		if (acceptOp('+')) return parseUnary();
		return parsePow();
	}
	function parsePow() {
		var l = parsePostfix();
		while (acceptOp('^')) l = { k: 'bin', op: '^', l: l, r: parsePostfix() };
		return l;
	}
	function parsePostfix() {
		var e = parsePrimary();
		while (toks[p].t === 'op' && (toks[p].v === '++' || toks[p].v === '--')) {
			e = { k: 'post', op: toks[p++].v, e: e };
		}
		return e;
	}
	function parsePrimary() {
		var t = peek();
		if (t.t === 'num') { p++; return { k: 'num', v: t.v }; }
		if (t.t === 'str') { p++; return { k: 'str', v: t.v }; }
		if (t.t === 'regex') { p++; return { k: 'regex', v: t.v }; }
		if (t.t === 'lparen') { p++; var e = parseExpr(); expect('rparen'); return e; }
		if (t.t === 'op' && t.v === '$') {
			p++;
			var idx = parsePrimary();
			return { k: 'field', e: idx };
		}
		if (t.t === 'name') {
			p++;
			var nm = t.v;
			if (nm === 'length' && !(toks[p] && toks[p].t === 'lparen')) {
				return { k: 'call', name: 'length', args: [] };
			}
			var args = null;
			if (toks[p].t === 'lparen') {
				p++;
				args = [];
				if (toks[p].t !== 'rparen') {
					do {
						if (toks[p].t === 'rparen') break;
						args.push(parseExpr());
					} while (accept('comma'));
				}
				expect('rparen');
				return { k: 'call', name: nm, args: args };
			}
			var sub = null;
			if (toks[p].t === 'lbracket') {
				p++;
				sub = parseExpr();
				expect('rbracket');
			}
			return { k: 'var', name: nm, index: sub };
		}
		throw new Error('awk: unexpected token ' + JSON.stringify(t.v || t.t));
	}

	function parseBlock() {
		expect('lbrace');
		var body = [];
		skipNl();
		while (toks[p].t !== 'rbrace') {
			if (toks[p].t === 'eof') throw new Error('awk: unexpected EOF in block');
			body.push(parseStmt());
			skipNl();
		}
		expect('rbrace');
		return body;
	}

	function parseStmt() {
		skipNl();
		if (toks[p].t === 'lbrace') return { k: 'block', body: parseBlock() };
		if (toks[p].t === 'name') {
			var v = toks[p].v;
			if (v === 'if') {
				p++;
				expect('lparen');
				var c = parseExpr();
				expect('rparen');
				skipNl();
				var a = parseStmt();
				skipNl();
				var b = null;
				if (toks[p].t === 'name' && toks[p].v === 'else') { p++; skipNl(); b = parseStmt(); }
				return { k: 'if', c: c, a: a, b: b };
			}
			if (v === 'while') {
				p++;
				expect('lparen');
				var wc = parseExpr();
				expect('rparen');
				skipNl();
				return { k: 'while', c: wc, body: parseStmt() };
			}
			if (v === 'do') {
				p++;
				skipNl();
				var dbody = parseStmt();
				skipNl();
				if (toks[p].t === 'name' && toks[p].v === 'while') p++;
				expect('lparen');
				var dc = parseExpr();
				expect('rparen');
				return { k: 'dowhile', c: dc, body: dbody };
			}
			if (v === 'for') {
				p++;
				expect('lparen');
				// for (x in arr) or for (init; cond; step)
				if (toks[p].t === 'name') {
					var save = p;
					var nm = toks[p++].v;
					if (toks[p].t === 'name' && toks[p].v === 'in') {
						p++;
						var arr = toks[p++].v;
						expect('rparen');
						skipNl();
						return { k: 'forin', v: nm, arr: arr, body: parseStmt() };
					}
					p = save;
				}
				var init = null, cond = null, step = null;
				if (toks[p].t !== 'semi') init = parseExpr();
				expect('semi');
				if (toks[p].t !== 'semi') cond = parseExpr();
				expect('semi');
				if (toks[p].t !== 'rparen') step = parseExpr();
				expect('rparen');
				skipNl();
				return { k: 'for', init: init, c: cond, step: step, body: parseStmt() };
			}
			if (v === 'break') { p++; return { k: 'break' }; }
			if (v === 'continue') { p++; return { k: 'continue' }; }
			if (v === 'next') { p++; return { k: 'next' }; }
			if (v === 'exit') { p++; var ec = null; if (!(toks[p].t === 'semi' || toks[p].t === 'nl' || toks[p].t === 'rbrace' || toks[p].t === 'eof')) ec = parseExpr(); return { k: 'exit', e: ec }; }
			if (v === 'print' || v === 'printf') {
				p++;
				var args = [];
				var lastWasGt = false;
				while (toks[p].t !== 'semi' && toks[p].t !== 'nl' && toks[p].t !== 'rbrace' && toks[p].t !== 'eof') {
					if (toks[p].t === 'op' && (toks[p].v === '>' || toks[p].v === '>>' || toks[p].v === '|')) {
						// output redirection: unsupported -> parse and ignore
						p++;
						parseConcat();
						continue;
					}
					args.push(parseExpr());
					if (toks[p].t === 'comma') { p++; continue; }
					if (toks[p].t !== 'semi' && toks[p].t !== 'nl' && toks[p].t !== 'rbrace' && toks[p].t !== 'eof') break;
				}
				return { k: v, args: args };
			}
		}
		if (toks[p].t === 'op' && toks[p].v === ';') { p++; return { k: 'nop' }; }
		// expression statement / assignment
		var e = parseExpr();
		return { k: 'expr', e: e };
	}

	// program = items; item = pattern? block | pattern
	var items = [];
	skipNl();
	while (toks[p].t !== 'eof') {
		if (toks[p].t === 'name' && toks[p].v === 'BEGIN') {
			p++;
			skipNl();
			items.push({ begin: parseBlock() });
		} else if (toks[p].t === 'name' && toks[p].v === 'END') {
			p++;
			skipNl();
			items.push({ end: parseBlock() });
		} else if (toks[p].t === 'lbrace') {
			items.push({ action: parseBlock() });
		} else {
			var pat = parseExpr();
			var pat2 = null;
			if (accept('comma')) {
				skipNl();
				pat2 = parseExpr();
			}
			skipNl();
			var act = null;
			if (toks[p].t === 'lbrace') act = parseBlock();
			items.push({ pattern: pat, pattern2: pat2, action: act });
		}
		skipNl();
	}
	return items;
}

// ---- runtime -----------------------------------------------------------
var vars = Object.create(null);
var arrays = Object.create(null);
var fields = [''];

function setVar(name, v) { vars[name] = v; }
function getVar(name) {
	if (name === 'NR') return vars.NR || 0;
	if (name in vars) return vars[name];
	return '';
}
function truthy(v) {
	if (typeof v === 'number') return v !== 0;
	if (v === undefined || v === null) return false;
	if (Array.isArray(v)) return v.length > 0;
	var s = String(v);
	return s !== '' && s !== '0';
}
function toNum(v) {
	if (typeof v === 'number') return v;
	var n = parseFloat(String(v));
	return isNaN(n) ? 0 : n;
}
function toStr(v) {
	if (v === undefined || v === null) return '';
	return String(v);
}
function numOut(n) {
	if (Number.isInteger(n)) return String(n);
	return String(n);
}

function setField(i, value) {
	if (i === 0) { setRecord(toStr(value)); return; }
	fields[i] = toStr(value);
	while (fields.length && fields[fields.length - 1] === '') fields.pop();
}

function splitRecord(line, fsre) {
	if (fsre === ' ') {
		var parts = line.split(/[ \t]+/);
		while (parts.length && parts[0] === '') parts.shift();
		while (parts.length && parts[parts.length - 1] === '') parts.pop();
		return parts;
	}
	if (fsre instanceof RegExp) return line.split(fsre);
	return line.split(toStr(fsre));
}

function setRecord(line) {
	fields = [line].concat(splitRecord(line, fsRe()));
	vars.NF = fields.length - 1;
}

function fsRe() {
	var fsVal = getVar('FS');
	if (fsVal === '' || fsVal === undefined) return ' ';
	if (fsVal instanceof RegExp) return fsVal;
	return toStr(fsVal);
}

function regexOf(node) {
	if (node.k === 'regex') return new RegExp(node.v);
	return new RegExp(toStr(evaluate(node)));
}

function evalArgs(args) {
	return args.map(evaluate);
}

function evaluate(e) {
	switch (e.k) {
	case 'num': return e.v;
	case 'str': return e.v;
	case 'regex': return new RegExp(e.v);
	case 'field': {
		var i = Math.trunc(toNum(evaluate(e.e)));
		return fields[i] === undefined ? '' : fields[i];
	}
	case 'var': {
		if (e.index) {
			var arr = arrays[e.name] || (arrays[e.name] = Object.create(null));
			var key = toStr(evaluate(e.index));
			return arr[key] === undefined ? '' : arr[key];
		}
		return getVar(e.name);
	}
	case 'concat': return toStr(evaluate(e.l)) + toStr(evaluate(e.r));
	case 'cond': return truthy(evaluate(e.c)) ? evaluate(e.a) : evaluate(e.b);
	case 'or': return truthy(evaluate(e.l)) ? 1 : (truthy(evaluate(e.r)) ? 1 : 0);
	case 'and': return truthy(evaluate(e.l)) && truthy(evaluate(e.r)) ? 1 : 0;
	case 'not': return truthy(evaluate(e.e)) ? 0 : 1;
	case 'neg': return -toNum(evaluate(e.e));
	case 'in': {
		var arr2 = arrays[e.r.name];
		var key2 = toStr(evaluate(e.l));
		return arr2 && key2 in arr2 ? 1 : 0;
	}
	case 'match': {
		var hay = toStr(evaluate(e.l));
		var re = regexOf(e.r);
		var m = re.test(hay) ? 1 : 0;
		return e.neg ? 1 - m : m;
	}
	case 'bin': {
		var op = e.op;
		if (op === '&&') return truthy(evaluate(e.l)) && truthy(evaluate(e.r)) ? 1 : 0;
		if (op === '||') return truthy(evaluate(e.l)) || truthy(evaluate(e.r)) ? 1 : 0;
		var l = evaluate(e.l), r = evaluate(e.r);
		switch (op) {
		case '+': return toNum(l) + toNum(r);
		case '-': return toNum(l) - toNum(r);
		case '*': return toNum(l) * toNum(r);
		case '/': return toNum(r) === 0 ? 0 : toNum(l) / toNum(r);
		case '%': return toNum(r) === 0 ? 0 : toNum(l) % toNum(r);
		case '^': return Math.pow(toNum(l), toNum(r));
		case '==': return toStr(l) === toStr(r) || toNum(l) === toNum(r) ? 1 : 0;
		case '!=': return !(toStr(l) === toStr(r) || toNum(l) === toNum(r)) ? 1 : 0;
		case '<': return (typeof l === 'number' || typeof r === 'number') ? (toNum(l) < toNum(r) ? 1 : 0) : (toStr(l) < toStr(r) ? 1 : 0);
		case '>': return (typeof l === 'number' || typeof r === 'number') ? (toNum(l) > toNum(r) ? 1 : 0) : (toStr(l) > toStr(r) ? 1 : 0);
		case '<=': return (typeof l === 'number' || typeof r === 'number') ? (toNum(l) <= toNum(r) ? 1 : 0) : (toStr(l) <= toStr(r) ? 1 : 0);
		case '>=': return (typeof l === 'number' || typeof r === 'number') ? (toNum(l) >= toNum(r) ? 1 : 0) : (toStr(l) >= toStr(r) ? 1 : 0);
		}
		return 0;
	}
	case 'post': {
		var old = toNum(evaluate(e.e));
		var nv = e.op === '++' ? old + 1 : old - 1;
		assignTo(e.e, nv);
		return old;
	}
	case 'call': return callBuiltin(e);
	}
	throw new Error('awk: cannot evaluate ' + e.k);
}

function callBuiltin(e) {
	var a = e.args ? evalArgs(e.args) : [];
	var name = e.name;
	switch (name) {
	case 'length':
		if (!a.length) return toStr(fields[0]).length;
		if (e.args[0] && e.args[0].k === 'var' && e.args[0].index === null && arrays[e.args[0].name] && !(e.args[0].name in vars))
			return Object.keys(arrays[e.args[0].name]).length;
		return toStr(a[0]).length;
	case 'substr': return toStr(a[0]).substr(Math.trunc(toNum(a[1])) - 1, a.length > 2 ? Math.trunc(toNum(a[2])) : undefined);
	case 'index': {
		var idx = toStr(a[0]).indexOf(toStr(a[1]));
		return idx < 0 ? 0 : idx + 1;
	}
	case 'split': {
		var s = toStr(a[0]);
		var arrName = e.args[1] && e.args[1].name ? e.args[1].name : toStr(a[1]);
		var arr = arrays[arrName] || (arrays[arrName] = Object.create(null));
		var fsArg = a.length > 2 ? a[2] : getVar('FS');
		var parts = splitRecord(s, fsArg instanceof RegExp ? fsArg : fsArg);
		for (var k in arr) delete arr[k];
		for (var i = 0; i < parts.length; i++) arr[String(i + 1)] = parts[i];
		return parts.length;
	}
	case 'sub': case 'gsub': {
		var re = a[0] instanceof RegExp ? a[0] : new RegExp(toStr(a[0]));
		var repl = toStr(a[1]);
		var targetNode = e.args[2];
		var text = targetNode ? toStr(evaluate(targetNode)) : toStr(fields[0]);
		var count = 0;
		var replaced = text.replace(name === 'gsub' ? new RegExp(re.source, 'g') : re, function (m) {
			count++;
			return repl.replace(/&/g, m).replace(/\\&/g, '&');
		});
		if (targetNode) {
			if (targetNode.k === 'field') {
				var fi = Math.trunc(toNum(evaluate(targetNode.e)));
				if (fi === 0) setRecord(replaced); else setField(fi, replaced);
			} else if (targetNode.k === 'var' && !targetNode.index) {
				setVar(targetNode.name, replaced);
			}
		} else {
			setRecord(replaced);
		}
		return count;
	}
	case 'match': {
		var hay = toStr(a[0]);
		var re2 = a[1] instanceof RegExp ? a[1] : new RegExp(toStr(a[1]));
		var m = re2.exec(hay);
		if (!m) { vars.RSTART = 0; vars.RLENGTH = 0; return 0; }
		vars.RSTART = m.index + 1;
		vars.RLENGTH = m[0].length;
		return m.index + 1;
	}
	case 'toupper': return toStr(a[0]).toUpperCase();
	case 'tolower': return toStr(a[0]).toLowerCase();
	case 'sprintf': return sprintf(toStr(a[0]), a.slice(1));
	case 'int': return Math.trunc(toNum(a[0]));
	case 'sqrt': return Math.sqrt(toNum(a[0]));
	case 'sin': return Math.sin(toNum(a[0]));
	case 'cos': return Math.cos(toNum(a[0]));
	case 'atan2': return Math.atan2(toNum(a[0]), toNum(a[1]));
	case 'exp': return Math.exp(toNum(a[0]));
	case 'log': return Math.log(toNum(a[0]));
	case 'rand': return Math.random();
	case 'srand': { var seed = a.length ? toNum(a[0]) : Date.now(); seededRandom(seed); return seed; }
	}
	throw new Error('awk: unknown function ' + name);
}

var seedState = 1;
function seededRandom(seed) {
	seedState = seed;
	var x = Math.sin(seedState) * 10000;
	Math.random = function () {
		seedState = (seedState * 1103515245 + 12345) % 2147483648;
		return seedState / 2147483648;
	};
}

function sprintf(fmt, args) {
	var i = 0;
	return toStr(fmt).replace(/%([-+ 0#]*)(\d+)?(?:\.(\d+))?([diouxXeEfgGsc%])/g, function (m, flags, width, prec, conv) {
		if (conv === '%') return '%';
		var v = args[i++];
		if (conv === 's') {
			var s = toStr(v);
			if (prec !== undefined) s = s.slice(0, parseInt(prec, 10));
			if (width) s = pad(s, parseInt(width, 10), flags);
			return s;
		}
		if (conv === 'c') return String.fromCharCode(Math.trunc(toNum(v)));
		var n = toNum(v);
		var out;
		if (conv === 'd' || conv === 'i') out = String(Math.trunc(n));
		else if (conv === 'o') out = Math.trunc(n).toString(8);
		else if (conv === 'x') out = Math.trunc(n).toString(16);
		else if (conv === 'X') out = Math.trunc(n).toString(16).toUpperCase();
		else if (conv === 'u') out = String(Math.trunc(n) >>> 0);
		else if (conv === 'f') out = n.toFixed(prec === undefined ? 6 : parseInt(prec, 10));
		else if (conv === 'e' || conv === 'E') { out = n.toExponential(prec === undefined ? 6 : parseInt(prec, 10)); if (conv === 'E') out = out.toUpperCase(); }
		else if (conv === 'g' || conv === 'G') out = String(n);
		else out = String(n);
		if (width) out = pad(out, parseInt(width, 10), flags);
		return out;
	});
}

function pad(s, width, flags) {
	flags = flags || '';
	while (s.length < width) {
		if (flags.indexOf('-') >= 0) s += ' ';
		else if (flags.indexOf('0') >= 0 && /^[-+]?[0-9.]/.test(s)) {
			var neg = s[0] === '-';
			s = neg ? '-' + ('0' + s.slice(1)).padStart(width, '0') : s.padStart(width, '0');
		} else s = ' ' + s;
	}
	return s;
}

function testPat(pat) {
	if (!pat) return false;
	if (pat.k === 'regex') return new RegExp(pat.v).test(fields[0]);
	return truthy(evaluate(pat));
}

function assignTo(node, value) {
	if (node.k === 'var' && !node.index) { setVar(node.name, value); return; }
	if (node.k === 'var' && node.index) {
		var arr = arrays[node.name] || (arrays[node.name] = Object.create(null));
		arr[toStr(evaluate(node.index))] = value;
		return;
	}
	if (node.k === 'field') {
		setField(Math.trunc(toNum(evaluate(node.e))), value);
		return;
	}
	throw new Error('awk: cannot assign');
}

var CTRL = { k: 'control' };
function execStmt(s) {
	switch (s.k) {
	case 'nop': return undefined;
	case 'block': for (var i = 0; i < s.body.length; i++) { var r = execStmt(s.body[i]); if (r !== undefined) return r; } return undefined;
	case 'expr': { doAssign(s.e); return undefined; }
	case 'print': {
		var vals = evalArgs(s.args);
		var out = '';
		if (!vals.length) out = toStr(fields[0]);
		else {
			var ofs = toStr(getVar('OFS') === '' ? ' ' : getVar('OFS'));
			out = vals.map(function (v) { return numOut(v); }).join(ofs.indexOf('\\t') >= 0 ? '\t' : ofs);
		}
		process.stdout.write(out + toStr(getVar('ORS') === '' ? '\n' : getVar('ORS')));
		return undefined;
	}
	case 'printf': {
		var vals2 = evalArgs(s.args);
		process.stdout.write(sprintf(toStr(vals2[0]), vals2.slice(1)));
		return undefined;
	}
	case 'if': return truthy(evaluate(s.c)) ? execStmt(s.a) : (s.b ? execStmt(s.b) : undefined);
	case 'while': {
		var guard = 0;
		while (truthy(evaluate(s.c))) {
			var r2 = execStmt(s.body);
			if (r2 === 'break') break;
			if (r2 === 'next' || r2 === 'exit') return r2;
			if (++guard > 10000000) throw new Error('awk: loop limit');
		}
		return undefined;
	}
	case 'dowhile': {
		do { var r3 = execStmt(s.body); if (r3 === 'break') break; if (r3 === 'next' || r3 === 'exit') return r3; }
		while (truthy(evaluate(s.c)));
		return undefined;
	}
	case 'for': {
		if (s.init) doAssign(s.init);
		var g2 = 0;
		while (!s.c || truthy(evaluate(s.c))) {
			var r4 = execStmt(s.body);
			if (r4 === 'break') break;
			if (r4 === 'next' || r4 === 'exit') return r4;
			if (s.step) doAssign(s.step);
			if (++g2 > 10000000) throw new Error('awk: loop limit');
		}
		return undefined;
	}
	case 'forin': {
		var arr3 = arrays[s.arr] || Object.create(null);
		var keys = Object.keys(arr3);
		for (var ki = 0; ki < keys.length; ki++) {
			setVar(s.v, keys[ki]);
			var r5 = execStmt(s.body);
			if (r5 === 'break') break;
			if (r5 === 'next' || r5 === 'exit') return r5;
		}
		return undefined;
	}
	case 'break': return 'break';
	case 'continue': return undefined;
	case 'next': return 'next';
	case 'exit': { if (s.e) setVar('exitCode', evaluate(s.e)); return 'exit'; }
	}
	throw new Error('awk: cannot execute ' + s.k);
}

function doAssign(e) {
	if (e.k === 'assign') {
		var v;
		if (e.op === '=') {
			v = evaluate(e.value);
		} else {
			var cur = toNum(evaluate(e.target));
			var rhs = toNum(evaluate(e.value));
			v = e.op === '+=' ? cur + rhs : e.op === '-=' ? cur - rhs
				: e.op === '*=' ? cur * rhs : e.op === '/=' ? (rhs ? cur / rhs : 0)
				: Math.pow(cur, rhs);
		}
		assignTo(e.target, v);
		return v;
	}
	return evaluate(e);
}

// ---- main --------------------------------------------------------------
var prog = null;
var progFiles = [];
var progText = null;
var rest = [];
var exitCodeEarly = 0;

try {
	for (var i = 0; i < ARGV_AWK.length; i++) {
		var a = ARGV_AWK[i];
		if (a === '-F') { setVar('FS', ARGV_AWK[++i]); continue; }
		if (a.indexOf('-F') === 0 && a.length > 2) { setVar('FS', a.slice(2)); continue; }
		if (a === '-f') { progFiles.push(ARGV_AWK[++i]); continue; }
		if (a === '-v') {
			var kv = ARGV_AWK[++i];
			var eq = kv.indexOf('=');
			setVar(kv.slice(0, eq), kv.slice(eq + 1));
			continue;
		}
		if (a.charAt(0) === '-' && a !== '-') { process.stderr.write('awk: unknown option ' + a + '\n'); process.exit(2); }
		if (progText === null && !progFiles.length) { progText = a; continue; }
		rest.push(a);
	}
	if (progText === null && !progFiles.length) {
		process.stderr.write("usage: awk [-F fs] [-v var=val] [-f progfile] 'program' [file ...]\n");
		process.exit(2);
	}
} catch (e) {
	process.stderr.write((e && e.message ? e.message : String(e)) + '\n');
	process.exit(2);
}

// -f files are read asynchronously: browser-node's *Sync fs calls throw
function loadPrograms(cb) {
	if (!progFiles.length) return cb(progText);
	var parts = [], idx = 0;
	(function nextFile() {
		if (idx >= progFiles.length) return cb(parts.join('\n'));
		var f = progFiles[idx++];
		fs.readFile(f, 'utf8', function (err, text) {
			if (err) {
				process.stderr.write("awk: can't open file " + f + '\n');
				process.exit(2);
			}
			parts.push(String(text));
			nextFile();
		});
	})();
}

loadPrograms(function (text) {
	try {
		prog = parseProgram(text);
		setVar('FS', getVar('FS') === '' ? ' ' : getVar('FS'));
		setVar('OFS', getVar('OFS') === '' ? ' ' : getVar('OFS'));
		setVar('ORS', getVar('ORS') === '' ? '\n' : getVar('ORS'));
		setVar('NR', 0); setVar('FNR', 0); setVar('NF', 0);

		function runBeginEnd(which) {
			for (var i = 0; i < prog.length; i++) if (prog[i][which]) {
				var r = execStmt({ k: 'block', body: prog[i][which] });
				if (r === 'exit') return true;
			}
			return false;
		}

		if (runBeginEnd('begin')) process.exit(toNum(getVar('exitCode')) || 0);

		var hasMain = prog.some(function (it) { return it.pattern || it.action; });
		if (!hasMain) { runBeginEnd('end'); process.exit(toNum(getVar('exitCode')) || 0); }

		var files = rest.length ? rest : ['-'];
		var exitNow = false;

		function processFile(idx) {
			if (idx >= files.length || exitNow) return finish();
			var f = files[idx];
			var onData = function (text) {
				setVar('FILENAME', f === '-' ? '' : f);
				var lines = String(text).split('\n');
				if (lines.length && lines[lines.length - 1] === '') lines.pop();
				for (var li = 0; li < lines.length; li++) {
					setVar('NR', toNum(getVar('NR')) + 1);
					setVar('FNR', toNum(getVar('FNR')) + 1);
					setRecord(lines[li]);
					for (var pi = 0; pi < prog.length; pi++) {
						var item = prog[pi];
						if (!item.pattern && !item.action) continue;
						var matched = true;
						if (item.pattern2) {
							var pStart = testPat(item.pattern);
							var pEnd = testPat(item.pattern2);
							if (!item.inRange) {
								matched = pStart;
								if (pStart) item.inRange = !pEnd;
							} else {
								matched = true;
								if (pEnd) item.inRange = false;
							}
						} else if (item.pattern) {
							matched = testPat(item.pattern);
						}
						if (!matched) continue;
						if (!item.action) { process.stdout.write(fields[0] + '\n'); continue; }
						var rr = execStmt({ k: 'block', body: item.action });
						if (rr === 'next') break;
						if (rr === 'exit') { exitNow = true; return finish(); }
					}
				}
				processFile(idx + 1);
			};
			if (f === '-') {
				var chunks = [];
				process.stdin.on('data', function (c) { chunks.push(String(c)); });
				process.stdin.on('end', function () { onData(chunks.join('')); });
				process.stdin.resume();
				return;
			}
			fs.readFile(f, 'utf8', function (err, text) {
				if (err) {
					process.stderr.write("awk: can't open file " + f + '\n');
					process.exit(2);
				}
				onData(text);
			});
		}
		function finish() {
			runBeginEnd('end');
			process.exit(toNum(getVar('exitCode')) || 0);
		}
		processFile(0);
	} catch (e) {
		process.stderr.write((e && e.message ? e.message : String(e)) + '\n');
		process.exit(2);
	}
});
