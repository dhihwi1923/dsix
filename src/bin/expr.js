#!/usr/bin/env node
// expr — evaluate an expression (arithmetic, string, comparison).
'use strict';
var args = process.argv.slice(2);
if (!args.length) {
	process.stderr.write('usage: expr EXPRESSION\n');
	process.exit(2);
}

var pos = 0;
function peek() { return args[pos]; }
function take() { return args[pos++]; }

function isNum(s) { return /^[-+]?[0-9]+$/.test(s); }

function primary() {
	var t = take();
	if (t === undefined) throw new Error('syntax error');
	if (t === '(') {
		var v = expression();
		if (take() !== ')') throw new Error('syntax error');
		return v;
	}
	return t;
}

function mul() {
	var l = primary();
	while (peek() === '*' || peek() === '/' || peek() === '%') {
		var op = take(), r = primary();
		var a = parseInt(l, 10) || 0, b = parseInt(r, 10) || 0;
		l = op === '*' ? a * b : op === '/' ? Math.trunc(a / b) : a % b;
	}
	return l;
}

function add() {
	var l = mul();
	while (peek() === '+' || peek() === '-') {
		var op = take(), r = mul();
		l = (parseInt(l, 10) || 0) + (op === '+' ? (parseInt(r, 10) || 0) : -(parseInt(r, 10) || 0));
	}
	return l;
}

function cmp() {
	var l = add();
	while (['=', '==', '!=', '<', '<=', '>', '>='].indexOf(peek()) >= 0) {
		var op = take(), r = add();
		var ln = isNum(l) && isNum(r) ? parseInt(l, 10) : l;
		var rn = isNum(l) && isNum(r) ? parseInt(r, 10) : r;
		var res = op === '=' || op === '==' ? (ln === rn ? 1 : 0)
			: op === '!=' ? (ln !== rn ? 1 : 0)
			: op === '<' ? (ln < rn ? 1 : 0)
			: op === '<=' ? (ln <= rn ? 1 : 0)
			: op === '>' ? (ln > rn ? 1 : 0)
			: (ln >= rn ? 1 : 0);
		l = res;
	}
	return l;
}

function andExpr() {
	var l = cmp();
	while (peek() === '&') {
		take();
		var r = cmp();
		l = (l !== '0' && l !== 0 && l !== '' && r !== '0' && r !== 0 && r !== '') ? 1 : 0;
	}
	return l;
}

function orExpr() {
	var l = andExpr();
	while (peek() === '|') {
		take();
		var r = andExpr();
		l = (l !== '0' && l !== 0 && l !== '' && l !== undefined) ? l : r;
	}
	return l;
}

function expression() {
	var l = orExpr();
	if (peek() === ':') {
		take();
		var r = expression();
		var m = /^(.*?)\s*:\s*(.*)$/.exec(l + ':' + r);
	}
	return l;
}

try {
	var v = expression();
	if (pos !== args.length) throw new Error('syntax error');
	process.stdout.write(String(v) + '\n');
	var zero = v === 0 || v === '0' || v === '' || v === undefined;
	process.exit(zero ? 1 : 0);
} catch (e) {
	process.stderr.write('expr: ' + e.message + '\n');
	process.exit(2);
}
