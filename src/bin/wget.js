#!/usr/bin/env node
// wget — download a URL to a file (http/https via the browser's XHR).
//
//   wget [-O FILE] [-q] URL
'use strict';
var fs = require('fs');
var http = require('http');
var https = null;
try { https = require('https'); } catch (e) { /* not available */ }

var out = null, quiet = false, url = null;
var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '-O') out = argv[++i];
	else if (a === '-q') quiet = true;
	else if (a === '-h' || a === '--help') {
		process.stdout.write('usage: wget [-q] [-O FILE] URL\n');
		process.exit(0);
	} else if (a.charAt(0) !== '-') url = a;
}
if (!url) { process.stderr.write('usage: wget [-q] [-O FILE] URL\n'); process.exit(1); }

var isHttps = url.indexOf('https://') === 0;
var rest = url.replace(/^https?:\/\//, '');
var slash = rest.indexOf('/');
var hostPart = slash < 0 ? rest : rest.slice(0, slash);
var pathPart = slash < 0 ? '/' : rest.slice(slash);
var port = isHttps ? 443 : 80;
if (hostPart.indexOf(':') >= 0) {
	var bits = hostPart.split(':');
	hostPart = bits[0];
	port = parseInt(bits[1], 10) || port;
}

var name = out;
if (!name) {
	var base = pathPart.split('?')[0].split('/').pop() || 'index.html';
	name = base;
}

var mod = isHttps && https ? https : http;
if (!quiet) process.stderr.write('-- ' + url + '\n');

var req = mod.get({ host: hostPart, port: port, path: pathPart }, function (res) {
	var chunks = [];
	res.on('data', function (c) { chunks.push(String(c)); });
	res.on('end', function () {
		var body = chunks.join('');
		fs.writeFile(name, body, function (err) {
			if (err) {
				process.stderr.write('wget: ' + name + ': ' + (err.code || 'I/O error') + '\n');
				return process.exit(1);
			}
			if (!quiet) process.stdout.write(name + ' (' + body.length + ' bytes)\n');
			process.exit(0);
		});
	});
});
if (req && req.on) {
	req.on('error', function (e) {
		process.stderr.write('wget: ' + (e && e.message ? e.message : e) + '\n');
		process.exit(1);
	});
} else if (req && req.end) {
	req.end();
}
