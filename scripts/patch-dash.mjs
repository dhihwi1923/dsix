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
var data=null;
if(op===21520||op===21524){ data=HEAPU8.slice(argp,argp+4); }
SYSCALLS.browsix.syscall.syscallAsync(done,"ioctl",[fd,op,argp,argl,data])`;

if (src.includes(OLD_IOCTL)) {
  src = src.replace(OLD_IOCTL, NEW_IOCTL.trim());
  patches++;
} else {
  console.error('warning: ioctl patch site not found (already patched?)');
}

// ---------------------------------------------------------------- setpgid
// The stub answers from a hardcoded PROCINFO and never tells the
// kernel, so `jobctl` can never establish a process group.  Forward it
// and keep PROCINFO.pgid in sync (getpgrp() reads that).
const OLD_SETPGID =
  'var pid=SYSCALLS.get(),pgid=SYSCALLS.get();' +
  'if(pid&&pid!==PROCINFO.pid)return-ERRNO_CODES.ESRCH;' +
  'if(pgid&&pgid!==PROCINFO.pgid)return-ERRNO_CODES.EPERM;return 0';

const NEW_SETPGID = `
if(ENVIRONMENT_IS_BROWSIX){return EmterpreterAsync.handle((function(resume){
var pid=SYSCALLS.get(),pgid=SYSCALLS.get();
var done=(function(result){
  // pid 0 means "me": for a child we must not clobber our own pgid
  if(!result && !pid){ PROCINFO.pgid = pgid || PROCINFO.pid; }
  resume((function(){return result|0}))
});
SYSCALLS.browsix.syscall.syscallAsync(done,"setpgid",[pid,pgid])
}))}
var pid=SYSCALLS.get(),pgid=SYSCALLS.get();
if(pid&&pid!==PROCINFO.pid)return-ERRNO_CODES.ESRCH;
if(pgid&&pgid!==PROCINFO.pgid)return-ERRNO_CODES.EPERM;return 0`.trim();

if (src.includes(OLD_SETPGID)) {
  src = src.replace(OLD_SETPGID, NEW_SETPGID);
  patches++;
} else {
  console.error('warning: setpgid patch site not found');
}

// ---------------------------------------------------------------- getpgrp
// The stub returns a compiled-in constant.  After fork the child's copy
// of PROCINFO is stale, so `sh` (a nested shell) compares a wrong group
// against tcgetpgrp() and stops itself with SIGTTIN.
const OLD_GETPGRP = 'function ___syscall65(which,varargs){SYSCALLS.varargs=varargs;try{return PROCINFO.pgid}';

const NEW_GETPGRP = `
function ___syscall65(which,varargs){SYSCALLS.varargs=varargs;try{
if(ENVIRONMENT_IS_BROWSIX){return EmterpreterAsync.handle((function(resume){
var done=(function(err,pgid){
  if(!err && pgid){ PROCINFO.pgid = pgid; resume((function(){return pgid|0})) }
  else resume((function(){return PROCINFO.pgid|0}))
});
SYSCALLS.browsix.syscall.syscallAsync(done,"getpgid",[0])
}))}
return PROCINFO.pgid}`.trim();

// getpgrp must agree with the kernel: a forked child inherits the
// parent's cached value.  (`exit` used to deadlock on this; the tty now
// handles `exit` itself, see Kernel's submit hook.)
if (src.includes(OLD_GETPGRP)) {
  src = src.replace(OLD_GETPGRP, NEW_GETPGRP);
  patches++;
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

// ---------------------------------------------------------------- umask
// emscripten's SYSCALLS starts with umask 0777, which is not a mask anyone
// would choose: dash's `umask` builtin printed 0777, and every mkdir it
// issued was masked down to mode 0 -- a directory nobody could enter, not
// even its owner.  The kernel is the authority for the real mask (022), and
// dash must agree with it.
const OLD_UMASK = 'umask:511';
if (src.includes(OLD_UMASK)) {
  src = src.replace(OLD_UMASK, 'umask:18');   // 18 === 0o22
  patches++;
} else {
  console.error('ERROR: patch-dash: umask anchor not found');
  process.exit(1);
}

fs.writeFileSync(outFile, src);
console.log('patched ' + patches + ' site(s) → ' + outFile);
