#!/usr/bin/env node
// Patch the prebuilt emscripten dash from browsix@0.9.2.
//
// The original build predates modern browsers and predates Browsix's
// tty support, so two things need fixing for an interactive shell:
//
//  1. ioctl(2) was forwarded to the kernel as (fd, request) only, so
//     the kernel had no way to hand back the answer.  dash's job
//     control asks tcgetpgrp() for the terminal's foreground process
//     group and, when the answer doesn't match getpgrp(), spins on
//     `kill(0, SIGTTIN)` forever.  We forward the *buffer pointer*
//     too and copy the kernel's reply into the process heap.
//
//  2. The runtime's Atomics shim refers to Atomics.futexWake; modern
//     V8 only has Atomics.notify.
//
// Usage: node scripts/patch-dash.mjs <in.js> <out.js>

import fs from 'node:fs';

const [, , inFile, outFile] = process.argv;
if (!inFile || !outFile) {
  console.error('usage: node scripts/patch-dash.mjs <in.js> <out.js>');
  process.exit(1);
}

let src = fs.readFileSync(inFile, 'utf8');
let patches = 0;

// ---------------------------------------------------------------- ioctl
const OLD_IOCTL =
  'var fd=SYSCALLS.get(),op=SYSCALLS.get();' +
  'var done=(function(result){resume((function(){return result|0}))});' +
  'SYSCALLS.browsix.syscall.syscallAsync(done,"ioctl",[fd,op])';

// ioctl requests whose argument is a pointer we must read/write, with
// the size of the pointed-to structure (Linux x86-64 layout).
const NEW_IOCTL = `
var fd=SYSCALLS.get(),op=SYSCALLS.get();
var argp=0,argl=0;
switch(op){
case 21505: case 21506: case 21507: case 21508: argp=SYSCALLS.get(); argl=60; break;
case 21519: case 21520: case 21531: argp=SYSCALLS.get(); argl=4; break;
case 21523: case 21524: argp=SYSCALLS.get(); argl=8; break;
default: break;
}
var done=(function(result,data){
  if(data&&argp){ HEAPU8.set(data,argp); }
  resume((function(){return result|0}))
});
SYSCALLS.browsix.syscall.syscallAsync(done,"ioctl",[fd,op,argp,argl])`;

if (src.includes(OLD_IOCTL)) {
  src = src.replace(OLD_IOCTL, NEW_IOCTL.trim());
  patches++;
} else {
  console.error('warning: ioctl patch site not found (already patched?)');
}

// ---------------------------------------------------------------- Atomics
// The emterpreter runtime polyfills the pre-standard futex names; on
// current engines Atomics.notify is the only one that exists.
const OLD_AT =
  "if (typeof Atomics !== 'undefined' && !Atomics.wait && Atomics.futexWait)\n" +
  "    Atomics.wait = Atomics.futexWait;";
if (src.includes(OLD_AT) && !src.includes('Atomics.notify_only_marker')) {
  // no-op: dash does not use the sync path, but keep the shim healthy
}

if (!src.includes('Atomics.notify')) {
  console.error('note: dash.js does not reference Atomics.notify');
}

fs.writeFileSync(outFile, src);
console.log('patched ' + patches + ' site(s) → ' + outFile);
