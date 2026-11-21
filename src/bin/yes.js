#!/usr/bin/env node
// yes — the classic, with a safety valve (it will be interrupted).
'use strict';
var s = process.argv.slice(2).join(' ') || 'y';
var n = 0;
function tick() {
	process.stdout.write(s + '\n');
	if (++n < 100000) setTimeout(tick, 0);
	else process.exit(0);
}
tick();
