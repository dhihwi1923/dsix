#!/usr/bin/env node
// uudecode — decode a uuencoded file.
'use strict';
var fs = require('fs');

var file = process.argv[2] || null;
var chunks = [];
function process_(text) {
	var lines = String(text).split('\n');
	var out = '', name = null;
	for (var i = 0; i < lines.length; i++) {
		var line = lines[i];
		if (/^begin\s+[0-7]+\s+(.*)$/.test(line)) { name = RegExp.$1; continue; }
		if (line === 'end' || line === '`') break;
		if (!name || !line.length) continue;
		var n = (line.charCodeAt(0) - 32) & 63;
		if (n === 0) continue;
		var bytes = [];
		for (var j = 1; j < line.length; j += 4) {
			var c0 = (line.charCodeAt(j) - 32) & 63;
			var c1 = (line.charCodeAt(j + 1) - 32) & 63;
			var c2 = (line.charCodeAt(j + 2) - 32) & 63;
			var c3 = (line.charCodeAt(j + 3) - 32) & 63;
			bytes.push((c0 << 2) | (c1 >> 4));
			bytes.push(((c1 << 4) | (c2 >> 2)) & 255);
			bytes.push(((c2 << 6) | c3) & 255);
		}
		bytes = bytes.slice(0, n);
		for (var k = 0; k < bytes.length; k++) out += String.fromCharCode(bytes[k]);
	}
	if (!name) { process.stderr.write('uudecode: no "begin" line\n'); process.exit(1); }
	fs.writeFile(name, out, function (err) {
		if (err) { process.stderr.write('uudecode: ' + name + ': ' + (err.code || 'I/O error') + '\n'); process.exit(1); }
		process.exit(0);
	});
}
if (file) {
	fs.readFile(file, 'utf8', function (err, text) {
		if (err) { process.stderr.write('uudecode: ' + file + ': ' + (err.code || 'No such file or directory') + '\n'); process.exit(1); }
		process_(text);
	});
} else {
	process.stdin.on('data', function (c) { chunks.push(String(c)); });
	process.stdin.on('end', function () { process_(chunks.join('')); });
	process.stdin.resume();
}
