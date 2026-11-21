#!/usr/bin/env node
'use strict';
var args = process.argv.slice(2);
if (args.indexOf('-a') >= 0)
	process.stdout.write('Browsix browsix 0.9.2 browser wasm32 posix\n');
else
	process.stdout.write('Browsix\n');
process.exit(0);
