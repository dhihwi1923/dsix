#!/usr/bin/env node
// caps — show what this page/runtime can do.
'use strict';
var out = '';
var caps = (typeof window !== 'undefined' && window.__browsixCaps) || {};
function row(k, v) { out += '  ' + k.padEnd(18) + v + '\n'; }
out += '\n  runtime capabilities\n\n';
row('SharedArrayBuffer', caps.sab ? 'yes' : 'no  (no COOP/COEP: wasm programs unavailable)');
row('crossOriginIsolated', caps.isolated ? 'yes' : 'no');
row('localStorage', caps.storage ? 'yes' : 'no  (files are lost on reload)');
row('serviceWorker', caps.sw ? 'available' : 'not available');
row('workers', typeof Worker !== 'undefined' ? 'yes (one per process)' : 'no');
row('shared memory', caps.sab ? 'yes' : 'no');
out += '\n';
process.stdout.write(out, function () { process.exit(0); });
