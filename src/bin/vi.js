#!/usr/bin/env node
// vi — a small modal editor in the busybox tradition.
//
// Supports: normal/insert/replace/command/search modes, motions
// h j k l w b e 0 $ ^ gg G, counts, operators d c y (dd cc yy dw cw y$ ...),
// x X r R s S C D J ~ p P u, / ? n N, and :w :q :wq :q! :e :set nu :N.
// Arrow keys work too.  No marks, no macros, no visual block.
'use strict';
var fs = require('fs');

var filename = null;
var rows = 24, cols = 80;
var buf = [''];                 // lines, without trailing newline
var cx = 0, cy = 0;             // 0-based cursor
var top = 0;                    // first visible line
var dirty = false;
var mode = 'normal';            // normal | insert | replace | command | search
var cmdline = '';
var searchDir = 1;
var lastSearch = '';
var lastChange = null;          // for `.` (very small subset)
var undoStack = [];
var pendingCount = '';
var pendingOp = null;           // {op: 'd'|'c'|'y', count}
var message = '';
var showNumbers = false;

function size() {
	return fs.readFileSync ? null : null;
}

function ttySize(cb) {
	fs.readFile('/proc/tty/size', 'utf8', function (err, text) {
		if (!err) {
			var p = String(text).trim().split(/\s+/);
			rows = parseInt(p[0], 10) || rows;
			cols = parseInt(p[1], 10) || cols;
		}
		cb();
	});
}

function write(s) { process.stdout.write(s); }

// ---- display width (CJK) -----------------------------------------------
// vi counts columns, not JS code units: a Chinese character occupies two
// cells, so cursor placement and line truncation have to use widths.
function cw(ch) {
	var cp = ch.codePointAt(0);
	if (cp < 32) return 0;
	if ((cp >= 0x0300 && cp <= 0x036f) || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x200b && cp <= 0x200f)) return 0;
	if ((cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) ||
		(cp >= 0xa960 && cp <= 0xa97f) || (cp >= 0xac00 && cp <= 0xd7a3) ||
		(cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe6f) ||
		(cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) ||
		(cp >= 0x1f300 && cp <= 0x1f64f) || (cp >= 0x1f900 && cp <= 0x1f9ff) ||
		(cp >= 0x20000 && cp <= 0x3fffd)) return 2;
	return 1;
}
function wstr(s) {
	var w = 0;
	for (var ch of s) w += cw(ch);
	return w;
}
/** First `cols` columns of `s` (cutting at a character boundary). */
function sliceW(s, cols) {
	var out = '', w = 0;
	for (var ch of s) {
		var c = cw(ch);
		if (w + c > cols) break;
		out += ch; w += c;
	}
	return out;
}
function esc(s) { return s; }

// ---- rendering ---------------------------------------------------------
function statusLine() {
	var name = filename || '[No Name]';
	var state = dirty ? ' [+]' : '';
	var pos = (cy + 1) + ',' + (cx + 1);
	var left = name + state;
	var right = pos + '  ' + Math.round((cy + 1) * 100 / Math.max(1, buf.length)) + '%';
	var fill = cols - wstr(left) - wstr(right) - 1;
	if (fill < 1) { left = sliceW(left, Math.max(0, cols - wstr(right) - 2)); fill = 1; }
	return left + new Array(fill + 1).join(' ') + right;
}

function clampCursor() {
	if (cy < 0) cy = 0;
	if (cy >= buf.length) cy = buf.length - 1;
	if (cx < 0) cx = 0;
	if (cx > buf[cy].length) cx = Math.max(0, buf[cy].length - (mode === 'insert' ? 0 : 1));
}

function scrollToCursor() {
	if (cy < top) top = cy;
	if (cy >= top + rows - 2) top = cy - (rows - 3);
	if (top < 0) top = 0;
}

function render() {
	var out = '\x1b[H';
	for (var r = 0; r < rows - 2; r++) {
		var ln = top + r;
		var text = '';
		if (ln < buf.length) {
			text = buf[ln];
			if (showNumbers) text = String(ln + 1).padStart(4, ' ') + ' ' + text;
		} else {
			text = '~';
		}
		out += sliceW(text, cols) + '\x1b[K\r\n';
	}
	out += '\x1b[7m' + sliceW(statusLine(), cols) + '\x1b[0m\r\n';
	if (mode === 'command') out += ':' + cmdline;
	else if (mode === 'search') out += (searchDir > 0 ? '/' : '?') + cmdline;
	else if (message) out += message;
	else out += '-- ' + (mode === 'insert' ? 'INSERT' : mode === 'replace' ? 'REPLACE' : 'NORMAL') + ' --';
	out += '\x1b[K';
	var screenRow = (cy - top) + 1;
	// column = display width of everything before the cursor on this line
	var curLine = (cy < buf.length) ? buf[cy] : '';
	var screenCol = (showNumbers ? 5 : 0) + wstr(curLine.slice(0, cx)) + 1;
	out += '\x1b[' + screenRow + ';' + screenCol + 'H';
	write(out);
}

// ---- undo --------------------------------------------------------------
function snapshot() {
	undoStack.push({ buf: buf.slice(), cx: cx, cy: cy });
	if (undoStack.length > 200) undoStack.shift();
}
function undo() {
	var s = undoStack.pop();
	if (!s) { message = 'Already at oldest change'; return; }
	buf = s.buf; cx = s.cx; cy = s.cy;
	dirty = true;
	message = '1 change; undo';
}

// ---- motions -----------------------------------------------------------
function moveTo(y, x) {
	cy = Math.min(Math.max(0, y), buf.length - 1);
	cx = Math.min(Math.max(0, x), Math.max(0, buf[cy].length - (mode === 'insert' ? 0 : 1)));
	clampCursor();
}

function wordForward(count) {
	for (var i = 0; i < count; i++) {
		var line = buf[cy];
		if (cx < line.length && !/\w/.test(line[cx]) && /\w/.test(line[cx + 1] || '')) cx++;
		while (cx < line.length && (/\w/.test(line[cx]) || line[cx] === '_')) cx++;
		while (cx < line.length && !(/\w/.test(line[cx]) || line[cx] === '_')) cx++;
		if (cx >= line.length) {
			if (cy < buf.length - 1) { cy++; cx = 0; } else { cx = Math.max(0, line.length - 1); break; }
		}
	}
	clampCursor();
}

function wordEnd(count) {
	for (var i = 0; i < count; i++) {
		var line = buf[cy];
		cx++;
		while (cx < line.length && !(/\w/.test(line[cx]) || line[cx] === '_')) cx++;
		while (cx < line.length && (/\w/.test(line[cx]) || line[cx] === '_')) cx++;
		cx = Math.max(0, cx - 1);
		if (cx >= line.length - 1 && cy < buf.length - 1) { cy++; cx = 0; }
	}
	clampCursor();
}

function wordBack(count) {
	for (var i = 0; i < count; i++) {
		if (cx === 0) {
			if (cy > 0) { cy--; cx = Math.max(0, buf[cy].length - 1); }
			continue;
		}
		var line = buf[cy];
		cx--;
		while (cx > 0 && !(/\w/.test(line[cx]) || line[cx] === '_')) cx--;
		while (cx > 0 && (/\w/.test(line[cx - 1]) || line[cx - 1] === '_')) cx--;
	}
	clampCursor();
}

function lineStart() { cx = 0; }
function lineEnd() { cx = Math.max(0, buf[cy].length - 1); }
function firstNonBlank() {
	var i = 0;
	while (i < buf[cy].length - 1 && buf[cy][i] === ' ') i++;
	cx = i;
}

function gotoLine(n) {
	cy = Math.min(Math.max(0, n - 1), buf.length - 1);
	firstNonBlank();
	top = Math.min(top, cy);
	scrollToCursor();
}

// ---- operators ---------------------------------------------------------
function rangeForMotion(motion, count) {
	// returns {a:{y,x}, b:{y,x}} inclusive
	var sy = cy, sx = cx;
	switch (motion) {
	case 'w': wordForward(count); break;
	case 'e': wordEnd(count); break;
	case 'b': wordBack(count); break;
	case '0': lineStart(); break;
	case '$': lineEnd(); break;
	case 'h': cx = Math.max(0, cx - count); break;
	case 'l': cx = Math.min(Math.max(0, buf[cy].length - 1), cx + count); break;
	case 'j': cy = Math.min(buf.length - 1, cy + count); break;
	case 'k': cy = Math.max(0, cy - count); break;
	case 'G': cy = buf.length - 1; firstNonBlank(); break;
	}
	var moved = (cy !== sy || cx !== sx);
	if (motion === 'w' || motion === 'e' || motion === 'G') {
		// exclusive-ish: those motions leave us after the target
	}
	return { a: { y: sy, x: sx }, b: { y: cy, x: cx }, moved: moved };
}

function deleteRange(a, b, change) {
	var startY = Math.min(a.y, b.y), endY = Math.max(a.y, b.y);
	var startX = (a.y < b.y) ? a.x : Math.min(a.x, b.x);
	var endX = (a.y < b.y) ? b.x : Math.max(a.x, b.x);
	var removed = [];
	if (startY === endY) {
		removed.push(buf[startY].slice(startX, endX + 1));
		buf[startY] = buf[startY].slice(0, startX) + buf[startY].slice(endX + 1);
		cx = startX; cy = startY;
	} else {
		for (var y = startY; y <= endY; y++) {
			if (y === startY) removed.push(buf[y].slice(startX));
			else if (y === endY) removed.push(buf[y].slice(0, endX + 1));
			else removed.push(buf[y]);
		}
		buf[startY] = buf[startY].slice(0, startX) + buf[endY].slice(endX + 1);
		buf.splice(startY + 1, endY - startY);
		cx = startX; cy = startY;
	}
	dirty = true;
	clampCursor();
	return removed;
}

function yankRange(a, b) {
	var startY = Math.min(a.y, b.y), endY = Math.max(a.y, b.y);
	var startX = (a.y < b.y) ? a.x : Math.min(a.x, b.x);
	var endX = (a.y < b.y) ? b.x : Math.max(a.x, b.x);
	var out = [];
	if (startY === endY) out.push(buf[startY].slice(startX, endX + 1));
	else {
		out.push(buf[startY].slice(startX));
		for (var y = startY + 1; y < endY; y++) out.push(buf[y]);
		out.push(buf[endY].slice(0, endX + 1));
	}
	cx = startX; cy = startY;
	return out;
}

var clipboard = { lines: [], linewise: false };

function deleteLines(n) {
	snapshot();
	var start = cy;
	var removed = buf.splice(cy, n);
	clipboard = { lines: removed, linewise: true };
	if (!buf.length) buf = [''];
	if (cy >= buf.length) cy = buf.length - 1;
	cx = 0;
	dirty = true;
	message = removed.length + ' line' + (removed.length > 1 ? 's' : '') + ' deleted';
}

function yankLines(n) {
	clipboard = { lines: buf.slice(cy, cy + n), linewise: true };
	message = clipboard.lines.length + ' line' + (clipboard.lines.length > 1 ? 's' : '') + ' yanked';
}

function paste(after) {
	snapshot();
	if (clipboard.linewise) {
		var at = after ? cy + 1 : cy;
		buf.splice.apply(buf, [at, 0].concat(clipboard.lines));
		cy = at;
	} else {
		var chunk = clipboard.lines;
		if (!chunk.length) return;
		if (chunk.length === 1) {
			var line = buf[cy];
			var atx = after ? Math.min(line.length, cx + 1) : cx;
			buf[cy] = line.slice(0, atx) + chunk[0] + line.slice(atx);
			cx = atx + chunk[0].length - 1;
		} else {
			var rest = buf[cy].slice(cx);
			buf[cy] = buf[cy].slice(0, cx) + chunk[0];
			var mid = chunk.slice(1, -1);
			buf.splice.apply(buf, [cy + 1, 0].concat(mid));
			buf.splice.apply(buf, [cy + 1 + mid.length, 0].concat([chunk[chunk.length - 1] + rest]));
			cy = cy + 1 + mid.length;
			cx = chunk[chunk.length - 1].length - 1;
		}
	}
	dirty = true;
	clampCursor();
}

// ---- search ------------------------------------------------------------
function searchNext(dir) {
	if (!lastSearch) return false;
	var n = buf.length;
	for (var i = 1; i <= n; i++) {
		var y = cy + dir * i;
		if (y < 0 || y >= n) continue;
		var hay = buf[y];
		var from = 0;
		var idx = hay.indexOf(lastSearch, dir > 0 ? (i === 1 ? cx + 1 : 0) : 0);
		if (dir < 0) {
			idx = hay.lastIndexOf(lastSearch);
		}
		if (idx >= 0 && (dir > 0 || idx < cx || y !== cy)) {
			cy = y; cx = idx;
			scrollToCursor();
			return true;
		}
	}
	message = 'Pattern not found: ' + lastSearch;
	return false;
}

// ---- insert mode helpers ----------------------------------------------
function enterInsert(where) {
	snapshot();
	if (where === 'a') cx = Math.min(buf[cy].length, cx + 1);
	else if (where === 'A') cx = buf[cy].length;
	else if (where === 'I') { firstNonBlank(); }
	else if (where === 'o') { buf.splice(cy + 1, 0, ''); cy++; cx = 0; }
	else if (where === 'O') { buf.splice(cy, 0, ''); cx = 0; }
	else if (where === 'S' || where === 'C') {
		buf[cy] = where === 'S' ? '' : buf[cy].slice(0, cx);
	}
	mode = 'insert';
	render();
}

function insertChar(ch) {
	var line = buf[cy];
	if (mode === 'replace') {
		buf[cy] = line.slice(0, cx) + ch + line.slice(Math.min(line.length, cx + 1));
		cx = Math.min(cx + ch.length, buf[cy].length - 1);
	} else {
		buf[cy] = line.slice(0, cx) + ch + line.slice(cx);
		cx += ch.length;
	}
	dirty = true;
}

function newlineInsert() {
	snapshot();
	var line = buf[cy];
	var before = line.slice(0, cx), after = line.slice(cx);
	buf[cy] = before;
	buf.splice(cy + 1, 0, after);
	cy++;
	cx = 0;
	dirty = true;
}

// ---- command line -----------------------------------------------------
function runEx(cmd) {
	message = '';
	var m = /^\s*(\d+)?\s*(.*)$/.exec(cmd);
	if (/^\d+$/.test(cmd.trim())) { gotoLine(parseInt(cmd.trim(), 10)); return; }
	if (cmd === 'noh') return;
	if (m[1]) { gotoLine(parseInt(m[1], 10)); return; }
	var rest = m[2];
	if (rest === 'w' || rest.indexOf('w ') === 0 || rest === 'wq' || rest === 'x' || rest === 'q' || rest === 'q!' || rest.indexOf('e') === 0 || rest.indexOf('set') === 0) {
		if (rest.indexOf('set') === 0) {
			var opt = rest.slice(4).trim();
			if (opt === 'nu' || opt === 'number') { showNumbers = true; message = ''; }
			else if (opt === 'nonu' || opt === 'nonumber') { showNumbers = false; message = ''; }
			else message = 'E518: Unknown option: ' + opt;
			return;
		}
		var target = rest.split(/\s+/)[1] || filename;
		if (!target && (rest.indexOf('w') === 0 || rest.indexOf('e') === 0)) { message = 'E32: No file name'; return; }
		if (rest.indexOf('w') === 0) {
			if (rest === 'wq' && dirty === false && false) { /* noop */ }
			if (target) {
				fs.writeFile(target, buf.join('\n') + '\n', function (err) {
					if (err) { message = 'E212: ' + (err.code || err.message); render(); return; }
					filename = target;
					dirty = false;
					if (rest === 'wq' || rest === 'x') return quit(0);
					message = '"' + (filename || target) + '" ' + buf.join('\n').length + 'C written';
					render();
				});
				return;
			}
		}
		if (rest === 'q') {
			if (dirty) { message = 'E37: No write since last change (add ! to override)'; return; }
			return quit(0);
		}
		if (rest === 'q!') return quit(0);
		if (rest.indexOf('e') === 0) {
			var ef = rest.split(/\s+/)[1] || filename;
			if (!ef) { message = 'E32: No file name'; return; }
			fs.readFile(ef, 'utf8', function (err, text) {
				if (err) { message = 'E484: Can\'t open file ' + ef; render(); return; }
				filename = ef;
				buf = String(text).split('\n');
				if (buf.length && buf[buf.length - 1] === '') buf.pop();
				if (!buf.length) buf = [''];
				cy = cx = top = 0; dirty = false;
				render();
			});
			return;
		}
		message = '';
		return;
	}
	message = 'E492: Not an editor command: ' + cmd;
}

// ---- input handling ----------------------------------------------------
function handleNormal(ch) {
	message = '';
	// counts
	if (/[1-9]/.test(ch) && !pendingOp) { pendingCount += ch; return; }

	var count = pendingCount ? parseInt(pendingCount, 10) : 0;

	if (pendingOp) {
		var op = pendingOp;
		pendingOp = null;
		pendingCount = '';
		if (op.op === 'd' || op.op === 'c') {
			if (ch === op.op) {
				// dd / cc
				var n = count || 1;
				if (op.op === 'd') deleteLines(n);
				else {
					snapshot();
					clipboard = { lines: buf.slice(cy, cy + n), linewise: true };
					buf.splice(cy, n, '');
					if (!buf.length) buf = [''];
					cx = 0;
					dirty = true;
					enterInsert('i');
					return;
				}
			} else if (ch === '$') {
				var a = { y: cy, x: cx }, b = { y: cy, x: Math.max(0, buf[cy].length - 1) };
				if (op.op === 'c') { snapshot(); deleteRange(a, b, true); enterInsert('i'); return; }
				var rem = deleteRange(a, b, false);
				clipboard = { lines: rem, linewise: false };
			} else {
				var r = rangeForMotion(ch === 'w' ? 'w' : ch, count || 1);
				if (r.moved) {
					var removed = deleteRange(r.a, r.b, op.op === 'c');
					if (op.op === 'c') { enterInsert('i'); return; }
					clipboard = { lines: removed, linewise: false };
					message = removed.length + ' lines changed';
				} else {
					message = 'motion failed';
				}
			}
			render();
			return;
		}
		if (op.op === 'y') {
			var yy = count || 1;
			if (ch === 'y') yankLines(yy);
			else {
				var rr = rangeForMotion(ch, yy);
				clipboard = { lines: yankRange(rr.a, rr.b), linewise: false };
				message = 'yanked';
			}
			render();
			return;
		}
	}

	switch (ch) {
	case 'h': cx = Math.max(0, cx - (count || 1)); break;
	case 'l': cx = Math.min(Math.max(0, buf[cy].length - 1), cx + (count || 1)); break;
	case 'j': cy = Math.min(buf.length - 1, cy + (count || 1)); clampCursor(); break;
	case 'k': cy = Math.max(0, cy - (count || 1)); clampCursor(); break;
	case 'w': wordForward(count || 1); break;
	case 'b': wordBack(count || 1); break;
	case 'e': wordEnd(count || 1); break;
	case '0': lineStart(); break;
	case '^': firstNonBlank(); break;
	case '$': lineEnd(); break;
	case 'G': cy = count ? count - 1 : buf.length - 1; cy = Math.min(cy, buf.length - 1); firstNonBlank(); break;
	case 'g': mode = 'gprefix'; break;
	case 'i': enterInsert('i'); return;
	case 'a': enterInsert('a'); return;
	case 'A': enterInsert('A'); return;
	case 'I': enterInsert('I'); return;
	case 'o': enterInsert('o'); return;
	case 'O': enterInsert('O'); return;
	case 'x': snapshot(); if (buf[cy].length) { buf[cy] = buf[cy].slice(0, cx) + buf[cy].slice(cx + 1); dirty = true; } clampCursor(); break;
	case 'X': snapshot(); if (cx > 0) { buf[cy] = buf[cy].slice(0, cx - 1) + buf[cy].slice(cx); cx--; dirty = true; } break;
	case 'r': mode = 'replace-one'; break;
	case 'R': mode = 'replace'; break;
	case 'D': snapshot(); buf[cy] = buf[cy].slice(0, cx); dirty = true; clampCursor(); break;
	case 'C': enterInsert('C'); return;
	case 's': snapshot(); buf[cy] = buf[cy].slice(0, cx) + buf[cy].slice(cx + 1); enterInsert('i'); return;
	case 'S': enterInsert('S'); return;
	case 'J': snapshot(); if (cy < buf.length - 1) { var joinWith = buf[cy].length ? ' ' : ''; buf[cy] = buf[cy] + joinWith + buf[cy + 1]; buf.splice(cy + 1, 1); dirty = true; } break;
	case '~': if (buf[cy][cx]) { var c = buf[cy][cx]; var nc = c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase(); buf[cy] = buf[cy].slice(0, cx) + nc + buf[cy].slice(cx + 1); cx++; dirty = true; } break;
	case 'p': paste(true); break;
	case 'P': paste(false); break;
	case 'u': undo(); break;
	case '.': if (lastChange) { /* not implemented: repeat */ message = 'repeat: not implemented'; } break;
	case 'd': pendingOp = { op: 'd' }; return;
	case 'c': pendingOp = { op: 'c' }; return;
	case 'y': pendingOp = { op: 'y' }; return;
	case ':': mode = 'command'; cmdline = ''; break;
	case '/': mode = 'search'; searchDir = 1; cmdline = ''; break;
	case '?': mode = 'search'; searchDir = -1; cmdline = ''; break;
	case 'n': searchNext(searchDir); break;
	case 'N': searchNext(-searchDir); break;
	case 'q': if (dirty) message = 'E37: No write since last change'; break;
	case 'Z': mode = 'zprefix'; break;
	default: break;
	}
	pendingCount = '';
	clampCursor();
	scrollToCursor();
	render();
}

function finishInsert() {
	if (!buf.length) buf = [''];
	mode = 'normal';
	if (cx > 0) cx--;
	clampCursor();
	render();
}

function handleInsert(ch) {
	if (ch === '\x1b') return finishInsert();
	if (ch === '\r' || ch === '\n') { newlineInsert(); return render(); }
	if (ch === '\x7f' || ch === '\b') {
		if (cx > 0) {
			buf[cy] = buf[cy].slice(0, cx - 1) + buf[cy].slice(cx);
			cx--;
			dirty = true;
			return render();
		}
		if (cy > 0) {
			var prevLen = buf[cy - 1].length;
			buf[cy - 1] += buf[cy];
			buf.splice(cy, 1);
			cy--; cx = prevLen;
			dirty = true;
			return render();
		}
		return;
	}
	if (ch === '\x04') return render();
	if (ch === '\t') ch = '\t';
	insertChar(ch);
	render();
}

var buffer = '';
function onKey(chunk) {
	buffer += String(chunk);
	while (buffer.length) {
		var ch = buffer[0];

		// escape sequences (arrows)
		if (ch === '\x1b' && buffer.length >= 3 && buffer[1] === '[') {
			var code = buffer[2];
			buffer = buffer.slice(3);
			if (mode === 'normal') {
				if (code === 'A') cy = Math.max(0, cy - 1);
				else if (code === 'B') cy = Math.min(buf.length - 1, cy + 1);
				else if (code === 'C') cx = Math.min(Math.max(0, buf[cy].length - 1), cx + 1);
				else if (code === 'D') cx = Math.max(0, cx - 1);
				clampCursor(); scrollToCursor(); render();
			}
			continue;
		}
		buffer = buffer.slice(1);

		if (mode === 'insert' || mode === 'replace') {
			if (ch === '\x1b') { finishInsert(); continue; }
			if (mode === 'replace' && ch !== '\r' && ch !== '\n') {
				// overwrite one char then stay in replace
				insertChar(ch);
				render();
				continue;
			}
			handleInsert(ch);
			continue;
		}
		if (mode === 'command' || mode === 'search') {
			if (ch === '\x1b') { mode = 'normal'; cmdline = ''; render(); continue; }
			if (ch === '\r' || ch === '\n') {
				var text = cmdline;
				var m = mode;
				mode = 'normal'; cmdline = '';
				if (m === 'search') {
					if (text) { lastSearch = text; searchNext(searchDir); }
				} else {
					runEx(text);
				}
				render();
				continue;
			}
			if (ch === '\x7f' || ch === '\b') { cmdline = cmdline.slice(0, -1); render(); continue; }
			cmdline += ch;
			render();
			continue;
		}
		if (mode === 'gprefix') {
			mode = 'normal';
			if (ch === 'g') { cy = 0; firstNonBlank(); scrollToCursor(); render(); }
			continue;
		}
		if (mode === 'zprefix') {
			mode = 'normal';
			if (ch === 'Z') { mode = 'command'; cmdline = 'q'; handleExKey(); }
			else if (ch === 'z') { render(); }
			continue;
		}
		if (mode === 'replace-one') {
			mode = 'normal';
			if (ch !== '\x1b' && buf[cy][cx] !== undefined) {
				snapshot();
				buf[cy] = buf[cy].slice(0, cx) + ch + buf[cy].slice(cx + 1);
				cx = Math.min(cx, Math.max(0, buf[cy].length - 1));
				dirty = true;
			}
			render();
			continue;
		}
		if (mode === 'normal') {
			if (ch === '\x1b') { pendingCount = ''; pendingOp = null; message = ''; render(); continue; }
			handleNormal(ch);
		}
	}
}

function handleExKey() { /* unused, kept for Z */ }

// ---- tty setup ---------------------------------------------------------
function raw(on, cb) {
	if (!on) {
		return fs.writeFile('/proc/tty/icanon', '1', function () {
			fs.writeFile('/proc/tty/echo', '1', function () { cb && cb(); });
		});
	}
	fs.writeFile('/proc/tty/icanon', '0', function () {
		fs.writeFile('/proc/tty/echo', '0', function () { cb && cb(); });
	});
}

function quit(code) {
	// Leave the screen and the terminal's line state clean, and do not
	// hang if one of these asynchronous writes never calls back: the shell
	// is waiting for us either way.
	var finished = false;
	function finish() {
		if (finished) return;
		finished = true;
		process.exit(code || 0);
	}
	setTimeout(finish, 400);
	fs.writeFile('/proc/tty/reset', '1', function () {
		raw(false, function () {
			process.stdout.write('\x1b[?1049l\x1b[2J\x1b[H', finish);
		});
	});
}

function loadFile(name, cb) {
	if (!name) { cb(); return; }
	fs.readFile(name, 'utf8', function (err, text) {
		if (err) { filename = name; message = '"' + name + '" [New File]'; return cb(); }
		buf = String(text).split('\n');
		if (buf.length && buf[buf.length - 1] === '') buf.pop();
		if (!buf.length) buf = [''];
		filename = name;
		dirty = false;
		cb();
	});
}

var argfile = null;
for (var i = 2; i < process.argv.length; i++) {
	if (process.argv[i].charAt(0) !== '-') { argfile = process.argv[i]; break; }
}

ttySize(function () {
	loadFile(argfile, function () {
		raw(true, function () {
			write('\x1b[?1049h');
			render();
			process.stdin.on('data', onKey);
			process.stdin.resume();
			// browser-node has no process.on, so restoring the terminal is
			// done explicitly on every exit path (see quit())

		});
	});
});
