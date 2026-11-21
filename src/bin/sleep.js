#!/usr/bin/env node
'use strict';
var arg = process.argv[2];
if (!arg) { process.stderr.write('usage: sleep SECONDS\n'); process.exit(1); }
var ms = parseFloat(arg) * 1000;
if (isNaN(ms) || ms < 0) { process.stderr.write('sleep: invalid time\n'); process.exit(1); }
setTimeout(function () { process.exit(0); }, Math.min(ms, 300000));
