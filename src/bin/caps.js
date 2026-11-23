#!/usr/bin/env node
// caps — show what this page/runtime can do.
'use strict';
var fs = require('fs');

function report(caps) {
	var out = '\n  runtime capabilities\n\n';
	function row(k, v) { out += '  ' + k.padEnd(20) + v + '\n'; }
	row('SharedArrayBuffer', caps.sab ? 'yes' : 'no  (no COOP/COEP: wasm programs unavailable)');
	row('crossOriginIsolated', caps.isolated ? 'yes' : 'no');
	row('localStorage', caps.storage ? 'yes' : 'no  (files are lost on reload)');
	row('serviceWorker', caps.sw ? 'available' : 'not available');
	row('workers', 'yes (one per process)');
	out += '\n';
	process.stdout.write(out, function () { process.exit(0); });
}

fs.readFile('/etc/browsix-caps', 'utf8', function (err, text) {
	var caps = {};
	if (!err) {
		try { caps = JSON.parse(String(text)); } catch (e) { caps = {}; }
	}
	report(caps);
});
