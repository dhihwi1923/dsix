#!/usr/bin/env node
// reset — clear the screen and put the terminal back into a sane state.
//
// `clear` only writes escape codes; after a program has turned echo off or
// left a half-typed line, the terminal needs more.  This writes the kernel
// control file first (so it works even when the terminal is unusable),
// then tells the emulator to reset itself.
'use strict';
var fs = require('fs');

// ESC c is RIS: full terminal reset (attributes, scrollback, modes).
// The extra clear is for emulators that ignore RIS.
var SEQUENCE = '\x1bc\x1b[3J\x1b[2J\x1b[H';

fs.writeFile('/proc/tty/reset', '1', function () {
	process.stdout.write(SEQUENCE, function () { process.exit(0); });
});
