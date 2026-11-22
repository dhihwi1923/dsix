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
w('  files\n');
w('    ls -la  cat  head  tail  wc  cp  mv  rm  mkdir  rmdir  touch  stat\n');
w('    du  df  ln  basename  dirname  realpath\n');
w('  text\n');
w('    grep -ivnclq  sed -n  sort -rnu  cut -d/-c  uniq -cdu  tr  diff\n');
w('  checksums\n');
w('    md5sum  sha1sum\n');
w('  processes\n');
w('    ps  kill  sleep  xargs  exec\n');
w('  system\n');
w('    env  which  date  time  uname  hostname  whoami  id  tty  uptime  su  passwd\n');
  w('    stty  seq  yes  clear  reset  tty  uptime\n');
w('\n');
w('  keyboard\n');
w('    Tab             complete commands and paths\n');
w('    Up / Down       history (persisted)\n');
w('    Ctrl-R          reverse search\n');
w('    Ctrl-C          interrupt the foreground job\n');
w('    Ctrl-Z          suspend it (then: jobs / fg / bg)\n');
w('    Ctrl-D          end of input / exit the shell\n');
w('\n');
process.exit(0);
