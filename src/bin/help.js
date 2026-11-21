#!/usr/bin/env node
// help — list what you can do in this system.
'use strict';

var out = process.stdout;

function w(s) { out.write(s); }

w('\n');
w('  Browsix — a POSIX-like system running inside your browser.\n');
w('\n');
w('  Every command below is a real process in its own Web Worker;\n');
w('  pipes and redirections are handled by the kernel.\n');
w('\n');
w('  shell builtins\n');
w('    cd <dir>        change directory\n');
w('    pwd             print working directory\n');
w('    exit            leave the shell\n');
w('\n');
w('  utilities in /usr/bin\n');
w('    ls cat cp rm mkdir rmdir mv echo grep head tail wc sort\n');
w('    tee touch stat sha1sum xargs exec curl\n');
w('\n');
w('  keyboard\n');
w('    Ctrl-C          interrupt the foreground job\n');
w('    Ctrl-D          end of input / exit the shell\n');
w('    Backspace       erase a character\n');
w('\n');
process.exit(0);
