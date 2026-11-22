#!/usr/bin/env node
// base64 — encode or decode base64 (-d), wrapping at 76 columns (-w N).
'use strict';
var fs = require('fs');

var decode = false, wrap = 76, files = [];
for (var i = 2; i < process.argv.length; i++) {
	var a = process.argv[i];
	if (a === '-d' || a === '--decode') decode = true;
	else if (a === '-w' || a === '--wrap') wrap = parseInt(process.argv[++i], 10) || 0;
	else if (a === '--') files = files.concat(process.argv.slice(i + 1));
	else if (a.charAt(0) === '-' && a !== '-') {
		process.stderr.write('base64: invalid option -- ' + a.slice(1) + '\n');
		process.exit(1);
	} else files.push(a);
}
if (!files.length) files = ['-'];

var ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encode(bytes) {
	var out = '';
	for (var i = 0; i < bytes.length; i += 3) {
		var b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2];
		out += ALPHA[b0 >> 2];
		out += ALPHA[((b0 & 3) << 4) | ((b1 === undefined ? 0 : b1) >> 4)];
		out += b1 === undefined ? '=' : ALPHA[((b1 & 15) << 2) | ((b2 === undefined ? 0 : b2) >> 6)];
		out += b2 === undefined ? '=' : ALPHA[b2 & 63];
	}
	return out;
}

function decodeText(text) {
	var clean = String(text).replace(/[^A-Za-z0-9+/=]/g, '');
	var out = [];
	for (var i = 0; i < clean.length; i += 4) {
		var c0 = ALPHA.indexOf(clean[i]), c1 = ALPHA.indexOf(clean[i + 1]);
		var c2 = ALPHA.indexOf(clean[i + 2]), c3 = ALPHA.indexOf(clean[i + 3]);
		if (c0 < 0 || c1 < 0) break;
		out.push((c0 << 2) | (c1 >> 4));
		if (c2 >= 0) out.push(((c1 & 15) << 4) | (c2 >> 2));
		if (c3 >= 0) out.push(((c2 & 3) << 6) | c3);
	}
	return out;
}

function toBytes(s) {
	var b = [];
	for (var i = 0; i < s.length; i++) {
		var c = s.charCodeAt(i);
		if (c < 128) b.push(c);
		else if (c < 2048) { b.push(192 | (c >> 6), 128 | (c & 63)); }
		else { b.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63)); }
	}
	return b;
}

function emit(text) {
	if (!wrap || decode) { process.stdout.write(text); return; }
	for (var i = 0; i < text.length; i += wrap)
		process.stdout.write(text.slice(i, i + wrap) + '\n');
}

var queue = files.slice();
(function next() {
	var f = queue.shift();
	if (!f) return process.exit(process.exitCode || 0);
	var handle = function (data) {
		if (decode) {
			var bytes = decodeText(data);
			var s = '';
			for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
			process.stdout.write(s);
		} else {
			emit(encode(toBytes(data)));
			if (wrap) process.stdout.write('\n');
		}
		next();
	};
	if (f === '-') {
		var chunks = [];
		process.stdin.on('data', function (c) { chunks.push(String(c)); });
		process.stdin.on('end', function () { handle(chunks.join('')); });
		process.stdin.resume();
		return;
	}
	fs.readFile(f, 'utf8', function (err, text) {
		if (err) {
			process.stderr.write('base64: ' + f + ': ' + (err.code || err.message) + '\n');
			process.exitCode = 1;
			return next();
		}
		handle(String(text));
	});
})();
