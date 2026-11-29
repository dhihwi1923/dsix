// Copyright 2016 The Browsix Authors. All rights reserved.
// Use of this source code is governed by the ISC
// license that can be found in the LICENSE file.

'use strict';

// injected by scripts/build.mjs
 declare var __BROWSIX_RELEASE__: string;
declare var __BROWSIX_RELEASE_TIME__: string;

import * as constants from './constants';
import { now } from './ipc';
import { Pipe, PipeFile, isPipe } from './pipe';
import { SocketFile, isSocket } from './socket';
import { DirFile, RegularFile, NullFile, RandomFile, resolve } from './file';
import { ProcTtyFile, isProcTtyPath, writeProcStat } from './procfs';
import { writeStat } from './vfs';
import { FsMeta, accessAllowed, META_PATH, UMASK, DEFAULT_UID, DEFAULT_GID } from './fsmeta';
import { ProcPsFile, ProcKillFile, isProcInfoPath } from './procinfo';
import { procLookup, procRootNames, ProcFile, ProcDirFile, ProcEnv } from './proc';
import { VirtualDirFile, isSyntheticDir, isDevicePath, deviceNumbers, makeRdev,
	virtualDirNames } from './vfs';
import { LineEditor } from './lineedit';
import { KernelLog } from './klog';
import { SerialFile } from './serial';
import { Tty, TtyFile, TtyOptions, TCGETS, TCSETS, TCSETSW, TCSETSF,
	TIOCGPGRP, TIOCSPGRP, TIOCGWINSZ, TIOCSWINSZ, FIONREAD,
	TERMIOS_BYTES } from './tty';
import { ExitCallback, OutputCallback, SyscallContext, SyscallResult,
	Syscall, ConnectCallback, IKernel, ITask, IFile, Environment } from './types';

import { saveTree, loadTree, clearTree, collect, saveLocal } from './persist';
import { HTTPParser } from './http_parser.cjs';
import * as bfs from 'browserfs-browsix-tmp';
import * as marshal from 'node-binary-marshal';

import { utf8Slice, utf8ToBytes } from '../browser-node/binding/buffer';

// controls the default of whether to delay the initialization message
// to a Worker to aid in debugging.
// These used to be compile-time constants.  Reading them from
// globalThis lets a developer flip them in the console
// (`window.__STRACE = true`) without rebuilding.
function flag(name: string, dflt: boolean): boolean {
	return (typeof globalThis !== 'undefined' && typeof (<any>globalThis)[name] !== 'undefined')
		? !!(<any>globalThis)[name] : dflt;
}
// dash was compiled with PROCINFO.pgid == 42; the terminal starts in
// that group so its job-control bootstrap agrees with us.
const BOOTSTRAP_PGRP = 42;

// The system's setuid programs: they authenticate the user and are allowed
// to take the identity named in BROWSIX_UID.  Nobody else can (see
// Task.applyIdentity); without this list `BROWSIX_UID=0 sh` would be a
// complete bypass of the permission bits.
const SETUID_PROGRAMS = ['/bin/login', '/usr/bin/login', '/bin/su', '/usr/bin/su',
	'/bin/passwd', '/usr/bin/passwd'];

let DEBUG = flag('__DEBUG', false);
let STRACE = flag('__STRACE', false);
// noisy diagnostics for ioctl on non-tty fds; flip to true when
// debugging a program that pokes termios on the wrong descriptor
let DEBUG_IOCTL = false;

let Buffer: any;

// Polyfill.  Previously, Atomics.wait was called Atomics.futexWait and
// Atomics.wake was called Atomics.futexWake.
declare var Atomics: any;
if (typeof Atomics !== 'undefined') {
	if (!Atomics.wait && Atomics.futexWait)
		Atomics.wait = Atomics.futexWait;
	// Atomics.wake was renamed Atomics.notify and the old name was
	// removed from V8; keep the legacy call sites working.
	if (!Atomics.wake && Atomics.notify)
		Atomics.wake = Atomics.notify;
	if (!Atomics.notify && Atomics.wake)
		Atomics.notify = Atomics.wake;
}

// returns a random, non-reserved port between 1024 and 65
function getRandomPort(): number {
	const min = 2<<9;
	const max = 2<<15;
	return Math.floor(Math.random() * (max - min)) + min;
}


// from + for John's BrowserFS
// TODO: don't copy paste code :\
if (true) {
	let g: any = global;

	let timeouts: [Function, any[]][] = [];
	const messageName = "zero-timeout-message";
	let canUsePostMessage = () => {
		if (typeof g.importScripts !== 'undefined' || !g.postMessage)
			return false;

		let isAsync = true;
		let oldOnMessage = g.onmessage;
		g.onmessage = function(): void { isAsync = false; };
		g.postMessage('', '*');
		g.onmessage = oldOnMessage;
		return isAsync;
	};
	if (canUsePostMessage()) {
		g.setImmediate = (fn: () => void, ...args: any[]) => {
			timeouts.push([fn, args]);
			g.postMessage(messageName, "*");
		};
		let handleMessage = (event: MessageEvent) => {
			if (event.source === self && event.data === messageName) {
				if (event.stopPropagation)
					event.stopPropagation();
				else
					event.cancelBubble = true;
			}

			if (timeouts.length > 0) {
				let [fn, args] = timeouts.shift();
				return fn.apply(this, args);
			}
		};
		g.addEventListener('message', handleMessage, true);
	} else {
		g.setImmediate = (fn: () => void, ...args: any[]) => {
			return setTimeout.apply(this, [fn, 0].concat(args));
		};
	}
}

// the following boilerplate allows us to use WebWorkers both in the
// browser and under node, and give the typescript compiler full
// information on the Worker type.  We have to disable tslint for this
// little dance, as it tries to tell us what we're doing is poor
// sportsmanship.
/* tslint:disable */
interface WorkerStatic {
	prototype: Worker;
	new(stringUrl: string): Worker;
}
declare var Worker: WorkerStatic;
if (typeof window === 'undefined' || typeof (<any>window).Worker === 'undefined')
	var Worker = <WorkerStatic>require('webworker-threads').Worker;
else
	var Worker = <WorkerStatic>(<any>window).Worker;
/* tslint:enable */

const PER_NONBLOCK = 0x40;
const PER_BLOCKING = 0x80;


const ENOTTY = 25;

const ENOENT = constants.ENOENT;
const EACCES = constants.EACCES;
const EINVAL = constants.EINVAL;
const EISDIR = constants.EISDIR;

const F_OK = constants.F_OK;
const R_OK = constants.R_OK;
const W_OK = constants.W_OK;
const X_OK = constants.X_OK;
const S_IRUSR = constants.S_IRUSR;
const S_IWUSR = constants.S_IWUSR;
const S_IXUSR = constants.S_IXUSR;

const O_APPEND = constants.O_APPEND;
const O_CREAT = constants.O_CREAT;
const O_EXCL = constants.O_EXCL;
const O_RDONLY = constants.O_RDONLY;
const O_RDWR = constants.O_RDWR;
const O_SYNC = constants.O_SYNC;
const O_TRUNC = constants.O_TRUNC;
const O_WRONLY = constants.O_WRONLY;
const O_NONBLOCK = constants.O_NONBLOCK;
const O_DIRECTORY = constants.O_DIRECTORY;

const PRIO_MIN = -20;
const PRIO_MAX = 20;

const O_CLOEXEC = 0x80000;
const O_LARGEFILE = 0x8000; // required for musl

// for fcntl
const F_DUPFD = 0;
const F_GETFD = 1;
const F_DUPFD_CLOEXEC = 1030; // F_DUPFD | O_CLOEXEC
const F_SETFD = 2;
const F_GETFL = 3;
const F_SETFL = 4;

const F_SETOWN = 8;
const F_GETOWN = 9;
const F_SETSIG = 10;
const F_GETSIG = 11;

const F_GETLK = 12;
const F_SETLK = 13;
const F_SETLKW = 14;

const F_SETOWN_EX = 15;
const F_GETOWN_EX = 16;

const F_GETOWNER_UIDS = 17;


// based on stringToFlags from node's lib/fs.js
function flagsToString(flag: any): string {
	'use strict';
	// Only mess with numbers
	if (typeof flag !== 'number') {
		return flag;
	}
	if (flag & O_NONBLOCK) {
		console.log('TODO: nonblocking flag');
	}
	flag &= ~(O_CLOEXEC|O_LARGEFILE|O_DIRECTORY|O_NONBLOCK);

	switch (flag) {
	case O_RDONLY:
		return 'r';
	case O_WRONLY:
		return 'w';
	case O_RDONLY | O_SYNC:
		return 'rs';
	case O_RDWR:
		return 'r+';
	case O_RDWR | O_SYNC:
		return 'rs+';
	case O_CREAT | O_WRONLY:
	case O_CREAT | O_WRONLY | O_TRUNC:
		return 'w';
	// POSIX allows O_CREAT|O_EXCL with no access mode (read-only); node
	// has no flag string for that, and 'wx' is what the caller means:
	// create it, and fail if it is already there.  tt locks its score
	// table exactly this way.
	case O_CREAT | O_EXCL:
	case O_CREAT | O_EXCL | O_TRUNC:
		return 'wx';
	case O_CREAT | O_WRONLY | O_EXCL:
	case O_CREAT | O_WRONLY | O_EXCL | O_TRUNC:
		return 'wx';
	case O_CREAT | O_RDWR:
	case O_CREAT | O_RDWR | O_TRUNC:
		return 'w+';
	case O_CREAT | O_RDWR | O_EXCL:
	case O_CREAT | O_RDWR | O_EXCL | O_TRUNC:
		return 'wx+';
	case O_APPEND | O_CREAT | O_WRONLY:
		return 'a';
	case O_APPEND | O_CREAT | O_WRONLY | O_EXCL:
		return 'ax';
	case O_APPEND | O_CREAT | O_RDWR:
		return 'a+';
	case O_APPEND | O_CREAT | O_RDWR | O_EXCL:
		return 'ax+';
	}

	throw new Error('Unknown file open flag: ' + flag);
}

/** Syscall arguments arrive as strings (JS userland) or bytes (wasm). */
function pathString(p: any): string {
	if (p instanceof Uint8Array)
		return utf8Slice(p, 0, p.length);
	return String(p);
}


export enum AF {
	UNSPEC = 0,
	LOCAL = 1,
	UNIX = 1,
	FILE = 1,
	INET = 2,
	INET6 = 10,
}

export enum SOCK {
	STREAM = 1,
	DGRAM = 2,
}

// The Browsix kernel supports both async syscalls, necessary for Go
// and Node and supported by all modern browsers, and sync syscalls
// for browsers with SharedArrayBuffer support, for fast
// asm.js/Emscripten programs.  The SyncSyscalls + AsyncSyscalls
// classes take care of normalizing the data before calling into a
// shared Syscalls instance that dispatches into either the Kernel or
// Task.

function syncSyscalls(sys: Syscalls, task: Task, sysret: (ret: number) => void): (n: number, args: number[]) => void {
	// Firefox doesn't support DataViews on SharedArrayBuffers:
	// https://bugzilla.mozilla.org/show_bug.cgi?id=1246597
	let dataViewWorks = true;
	try {
		let _ = new DataView(new SharedArrayBuffer(32), 0, 32);
	} catch (e) {
		dataViewWorks = false;
	}

	function bufferAt(off: number, len: number): Buffer {
		if (dataViewWorks) {
			return new Buffer(new DataView(task.sheap, off, len));
		} else {
			let tmp = new Uint8Array(task.sheap, off, len);
			let notShared = new ArrayBuffer(len);
			new Uint8Array(notShared).set(tmp);
			return new Buffer(new DataView(notShared));
		}
	}

	function arrayAt(off: number, len: number): Uint8Array {
		if (dataViewWorks) {
			return task.heapu8.subarray(off, off+len);
		} else {
			let tmp = new Uint8Array(task.sheap, off, len);
			let notShared = new ArrayBuffer(len);
			let notSharedArray = new Uint8Array(notShared);
			notSharedArray.set(tmp);
			return notSharedArray;
		}
	}

	function stringAt(ptr: number): string {
		let s = new Uint8Array(task.sheap, ptr);

		let len = 0;
		while (s[len] !== 0)
			len++;

		return utf8Slice(s, 0, len);
	}

	function stringArrayAt(ptr: number): string[] {
		if (!dataViewWorks) {
			console.log('FIXME: get data view working');
			return;
		}

		let arr: string[] = [];
		let i = 0;
		for (let i = 0; task.heap32[(ptr + i) >> 2] !== 0; i += 4) {
			let s = stringAt(task.heap32[(ptr + i) >> 2]);
			arr.push(s);
		}
		return arr;
	}

	let table: {[n: number]: Function} = {
		// read/write go through a staging Uint8Array: a Buffer built
		// directly on the SharedArrayBuffer accepts writes but does not
		// hand them back on read, so bytes silently never arrive.
		3: (fd: number, bufp: number, len: number): void => { // read
			let abuf = new Uint8Array(len);
			let buf = new Buffer(abuf.buffer);
			sys.pread(task, fd, buf, -1, (err: any, n: number) => {
				if (err) {
					sysret(typeof err === 'number' ? err : -1);
					return;
				}
				if (n > 0)
					task.heapu8.set(abuf.subarray(0, n), bufp);
				sysret(n);
			});
		},
		4: (fd: number, bufp: number, len: number): void => { // write
			let buf = task.heapu8.subarray(bufp, bufp + len);
			sys.pwrite(task, fd, buf, -1, (err: any, n: number) => {
				if (err) {
					sysret(typeof err === 'number' ? err : -1);
					return;
				}
				sysret(n);
			});
		},
		5: (pathp: number, flags: number, mode: number): void => { // open
			let path = stringAt(pathp);
			let sflags: string = flagsToString(flags);

			sys.open(task, path, sflags, mode, (err: number, fd: number) => {
				if ((typeof err === 'number') && err < 0)
					fd = err;
//				console.log('open(' + path + ') = ' + fd);
				sysret(fd|0);
			});
		},
		6: (fd: number): void => { // close
			sys.close(task, fd, sysret);
		},
		10: (pathp: number): void => { // unlink
			let path = stringAt(pathp);
//			console.log('unlink(' + path + ')');
			sys.unlink(task, path, (err: any) => {
				if (err && err.errno)
					sysret(-err.errno);
				else if (err)
					sysret(-1);
				else
					sysret(0);
			});
		},
		11: (filenamep: number, argv: number, envp: number): void => { // execve
			let filename = stringAt(filenamep);
			let args = stringArrayAt(argv);
			let env = stringArrayAt(envp);
			let senv: Environment = {};
			for (let i = 0; i < env.length; i++) {
				let pair = env[i];
				let n = pair.indexOf('=');
				if (n > 0)
					senv[pair.slice(0, n)] = pair.slice(n+1);
			}
			sys.execve(task, filename, args, senv, sysret);
		},
		12: (pathnamep: number): void => { // chdir
			let pathname = stringAt(pathnamep);
			sys.chdir(task, pathname, sysret);
		},
		20: (fd: number, op: number): void => { // getpid
			sysret(sys.getpid(task));
		},
		33: (pathp: number, amode: number): void => { // access
			let path = stringAt(pathp);
//			console.log('access(' + path + ')');
			sys.access(task, path, amode, sysret);
		},
		37: (pid: number, sig: number): void => { // kill
			sys.kill(task, pid, sig, sysret);
		},
		38: (oldNamep: number, newNamep: number): void => { // rename
			let oldName = stringAt(oldNamep);
			let newName = stringAt(newNamep);
			sys.rename(task, oldName, newName, sysret);
		},
		39: (pathp: number, mode: number): void => { // mkdir
			let path = stringAt(pathp);
			sys.mkdir(task, path, mode, sysret);
		},
		40: (pathp: number): void => { // rmdir
			let path = stringAt(pathp);
			sys.rmdir(task, path, sysret);
		},
		41: (fd1: number): void => { // dup
			sys.dup(task, fd1, sysret);
		},
		42: (pipefd: number, flags: number) => { // pipe2
			sys.pipe2(task, flags, (err: number, fd1: number, fd2: number) => {
				if (!err) {
					task.heap32[(pipefd>>2)] = fd1;
					task.heap32[(pipefd>>2)+1] = fd2;
				}
				sysret(err);
			});
		},
		54: (fd: number, op: number, argp: number, len: number): void => { // ioctl
			sys.ioctl(task, fd, op, argp, len, undefined, (err: number, data?: Uint8Array) => {
				if (data && argp > 0) {
					let dst = new Uint8Array(task.heap || task.sheap || new ArrayBuffer(0));
					dst.set(data, argp);
				}
				sysret(err);
			});
		},
		64: (fd: number, op: number): void => { // getppid
			sysret(sys.getppid(task));
		},
		60: (mask: number): void => { // umask
			// dash asks for this at startup (umask(0) returns the old
			// value); without it the shell assumed 0777 and every
			// mkdir it issued created a directory nobody could enter
			let t: any = task;
			let old = (typeof t.umask === 'number') ? t.umask : UMASK;
			if (mask >= 0 && mask <= 0o777)
				t.umask = mask & 0o777;
			sysret(old);
		},
		89: (pathp: number, bufp: number, bufsize: number): void => { // readlink
			sys.readlink(task, stringAt(pathp), (err: number, buf?: Uint8Array) => {
				if (err)
					return sysret(err);
				let n = Math.min(buf ? buf.length : 0, bufsize);
				if (n > 0)
					task.heapu8.subarray(bufp, bufp + n).set((<Uint8Array>buf).subarray(0, n));
				sysret(n);
			});
		},
		86: (oldp: number, newp: number): void => { // link
			sys.link(task, stringAt(oldp), stringAt(newp), sysret);
		},
		88: (targetp: number, pathp: number): void => { // symlink
			sys.symlink(task, stringAt(targetp), stringAt(pathp), sysret);
		},
		90: (pathp: number, mode: number): void => { // chmod
			sys.chmod(task, stringAt(pathp), mode, sysret);
		},
		91: (fd: number, mode: number): void => { // fchmod
			sys.fchmod(task, fd, mode, sysret);
		},
		92: (pathp: number, uid: number, gid: number): void => { // chown
			sys.chown(task, stringAt(pathp), uid, gid, sysret);
		},
		93: (fd: number, uid: number, gid: number): void => { // fchown
			sys.fchown(task, fd, uid, gid, sysret);
		},
		114: (pid: number, wstatus: number, options: number, rusage: number) => { // wait4
			sys.wait4(task, pid, options, (pid: number, wstatus?: number, rusage: any = null) => {
				wstatus = wstatus|0;
				if (wstatus)
					task.heap32[wstatus>>2] = wstatus;
				if (rusage)
					console.log('FIXME: wait4 rusage');
				sysret(pid);
			});
		},
		140: (fd: number, offhi: number, offlo: number, resultp: number, whence: number): void => { // llseek
			sys.llseek(task, fd, offhi, offlo, whence, (err: number, off: number) => {
				if (!err) {
					task.heap32[resultp >> 2] = off;
				}
				sysret(err);
			});
		},
		174: (act: number, oldact: number): void => { //rt_sigaction
//			console.log('TODO: rt_sigaction');
			sysret(0);
		},
		183: (bufp: number, size: number): void => { // getcwd
			// utf8ToBytes() returns a plain array here (not a typed
			// array), so .byteLength was undefined and getcwd(2) always
			// answered a zero-length string -- which is why every wasm
			// program resolved its relative paths against "/".
			let cwd = utf8ToBytes(sys.getcwd(task));
			if (cwd.length > size)
				cwd = cwd.slice(0, size);
			task.heapu8.subarray(bufp, bufp + size).set(cwd, 0);
			sysret(cwd.length);
		},
		195: (pathp: number, bufp: number): void => { // stat64
			let path = stringAt(pathp);
//			console.log('stat(' + path + ')');
			let len = marshal.fs.StatDef.length;
			let buf = arrayAt(bufp, len);
			sys.stat(task, path, buf, function(): void {
				// workaround for https://bugzilla.mozilla.org/show_bug.cgi?id=1246597
				if (!dataViewWorks)
					task.heapu8.subarray(bufp, bufp+len).set(buf);
				sysret.apply(this, arguments);
			});
		},
		196: (pathp: number, bufp: number): void => { // lstat64
			let path = stringAt(pathp);
//			console.log('lstat(' + path + ')');
			let len = marshal.fs.StatDef.length;
			let buf = arrayAt(bufp, len);
			sys.lstat(task, path, buf, function(): void {
				// workaround for https://bugzilla.mozilla.org/show_bug.cgi?id=1246597
				if (!dataViewWorks)
					task.heapu8.subarray(bufp, bufp+len).set(buf);
				sysret.apply(this, arguments);
			});
		},
		197: (fd: number, bufp: number): void => { // fstat64
//			console.log('fstat(' + path + ')');
			let len = marshal.fs.StatDef.length;
			let buf = arrayAt(bufp, len);
			sys.fstat(task, fd, buf, function(): void {
				if (!dataViewWorks)
					task.heapu8.subarray(bufp, bufp+len).set(buf);
				sysret.apply(this, arguments);
			});
		},
		220: (fd: number, dirp: number, count: number): void => { // getdents64
//			console.log('getdents64(' + fd + ')');
			let buf = arrayAt(dirp, count); // count is the number of bytes
			sys.getdents(task, fd, buf, sysret);
		},
		221: (fd: number, cmd: number, arg: number): void => { // fcntl64
			switch (cmd) {
			case F_DUPFD:
			case F_DUPFD_CLOEXEC: {
				// F_DUPFD means "lowest free fd >= arg", not "exactly
				// arg": dash's movefd() saves fd 1 with F_DUPFD 10 and
				// would otherwise clobber its own cached tty fd.
				let target = Math.max(arg | 0, 0);
				while (task.files[target] !== undefined)
					target++;
				return sys.dup3(task, fd, target, 0, sysret);
			}
			case F_GETFD:
				return sysret(0);
			case F_SETFD:
				console.log('TODO: fcntl(SETFD)');
				break;
			case F_GETFL:
				console.log('TODO: fcntl(GETFL)');
				break;
			case F_SETFL:
				console.log('TODO: fcntl(SETFL)');
				break;
			case F_GETLK:
				console.log('TODO: fcntl(GETLK)');
				break;
			case F_SETLK:
				console.log('TODO: fcntl(SETLK)');
				break;
			case F_SETLKW:
				console.log('TODO: fcntl(SETLKW)');
				break;
			case F_GETOWN_EX:
				console.log('TODO: fcntl(GETOWN_EX)');
				break;
			case F_SETOWN:
				console.log('TODO: fcntl(SETOWN)');
				break;
			case F_GETOWN:
				console.log('TODO: fcntl(GETOWN)');
				break;
			default:
				console.log('TODO: unrecognized fctl64 cmd: ' + cmd);
			}

			sysret(0);
		},
		252: (code: number): void => { // exit_group
			sys.exit(task, code);
		},
		900: (fd: number, flags: number): void => { // dsix: tty line discipline
			sys.ttyMode(task, fd, flags, sysret);
		},
		901: (): void => { // dsix: take a pending ^C
			let had = task.pendingSigint ? 1 : 0;
			task.pendingSigint = false;
			if (had)
				task.sigintAck = true;
			sysret(had);
		},
		902: (fd: number, bufp: number): void => { // dsix: struct winsize
			let f = task.files[fd];
			if (!f)
				return sysret(-constants.EBADF);
			if (!isTtyFile(f))
				return sysret(-constants.ENOTTY);
			let tty: any = (<any>f).tty;
			let heap = task.heapu8;
			// struct winsize { ws_row, ws_col, ws_xpixel, ws_ypixel }
			heap[bufp] = tty.rows & 0xff;
			heap[bufp + 1] = (tty.rows >> 8) & 0xff;
			heap[bufp + 2] = tty.cols & 0xff;
			heap[bufp + 3] = (tty.cols >> 8) & 0xff;
			for (let i = 4; i < 8; i++)
				heap[bufp + i] = 0;
			sysret(0);
		},
		903: (fd: number, op: number, ptr: number): void => { // dsix: termios lflag
			let f = task.files[fd];
			if (!f)
				return sysret(-constants.EBADF);
			if (!isTtyFile(f))
				return sysret(-constants.ENOTTY);
			let tty: any = (<any>f).tty;
			let heap = task.heapu8;
			if (op === 0) {
				// only the bits a console actually has; everything
				// else (IXON, OPOST, ...) is reported as the kernel's
				// fixed defaults so programs stop probing for it
				let lflag = 0x1 | 0x2 | 0x8 | 0x10 | 0x20 | 0x8000;
				if (!tty.isig) lflag &= ~0x1;
				if (!tty.icanon) lflag &= ~0x2;
				if (!tty.echo) lflag &= ~(0x8 | 0x10 | 0x20);
				heap[ptr] = lflag & 0xff;
				heap[ptr + 1] = (lflag >> 8) & 0xff;
				heap[ptr + 2] = (lflag >> 16) & 0xff;
				heap[ptr + 3] = (lflag >> 24) & 0xff;
				return sysret(0);
			}
			let lflag = heap[ptr] | (heap[ptr + 1] << 8) | (heap[ptr + 2] << 16) |
				(heap[ptr + 3] << 24);
			tty.setModes(!!(lflag & 0x2), !!(lflag & 0x8), !!(lflag & 0x1));
			task.ttyRawMode = !(lflag & 0x2);
			sysret(0);
		},
		330: (fd1: number, fd2: number, flags: number): void => { // dup3
			sys.dup3(task, fd1, fd2, flags, sysret);
		},
	};

	// syscall numbers that can change the writable layer.  The async path
	// marks these in dispatchSyscall(); blocking (wasm) programs never go
	// through it, so without this a session whose only writes come from a
	// C program would never be snapshotted.
	const MUTATING = { 4: 1, 5: 1, 10: 1, 38: 1, 39: 1, 40: 1, 86: 1, 88: 1, 90: 1, 91: 1, 92: 1, 93: 1, 221: 1 };

	return (n: number, args: number[]) => {
		if (!(n in table)) {
			console.log('sync syscall: unknown ' + n);
			sysret(-constants.ENOTSUP);
			return;
		}
		if (MUTATING[n]) {
			const k: any = (<any>task).kernel;
			if (k && typeof k.markPersistDirty === 'function')
				k.markPersistDirty();
		}
		if (STRACE)
			console.log('[' + task.pid + '] \tsys_' + n + '\t' + args[0]);

		table[n].apply(this, args);
	};
}


class AsyncSyscalls {
	[syscallName: string]: any;

	sys: Syscalls;

	constructor(sys: Syscalls) {
		this.sys = sys;
	}

	getcwd(ctx: SyscallContext): void {
		ctx.complete(utf8ToBytes(this.sys.getcwd(ctx.task)));
	}

	personality(ctx: SyscallContext, kind: number, heap: SharedArrayBuffer, off: number): void {
		this.sys.personality(ctx.task, kind, heap, off, ctx.complete.bind(ctx));
	}

	fork(ctx: SyscallContext, heap: ArrayBuffer, args: any): void {
		this.sys.fork(ctx.task, heap, args, ctx.complete.bind(ctx));
	}

	kill(ctx: SyscallContext, pid: number, sig: number): void {
		this.sys.kill(ctx.task, pid, sig, ctx.complete.bind(ctx));
	}

	setpgid(ctx: SyscallContext, pid: number, pgid: number): void {
		this.sys.setpgid(ctx.task, pid, pgid, ctx.complete.bind(ctx));
	}

	getpgid(ctx: SyscallContext, pid: number): void {
		this.sys.getpgid(ctx.task, pid, (err: number, pgid?: number) => {
			ctx.complete(err, pgid);
		});
	}

	getpgrp(ctx: SyscallContext): void {
		ctx.complete(0, this.sys.getpgrp(ctx.task));
	}

	execve(ctx: SyscallContext, filename: Uint8Array, args: Uint8Array[], env: Uint8Array[]): void {
		// TODO: see if its possible/useful to avoid
		// converting from uint8array to string here.
		let file = utf8Slice(filename, 0, filename.length);
		let sargs: string[] = [];
		let senv: Environment = {};
		for (let i = 0; i < args.length; i++) {
			let arg = args[i];
			sargs[i] = utf8Slice(arg, 0, arg.length);
		}
		for (let i = 0; i < env.length; i++) {
			let pair = utf8Slice(env[i], 0, env[i].length);
			let n = pair.indexOf('=');
			if (n > 0)
				senv[pair.slice(0, n)] = pair.slice(n+1);
		}

		this.sys.execve(ctx.task, file, sargs, senv, ctx.complete.bind(ctx));
	}

	fcntl64(ctx: SyscallContext, fd: number, cmd: number, arg: number): void {
		switch (cmd) {
		case F_DUPFD:
		case F_DUPFD_CLOEXEC: {
			let target = Math.max(arg | 0, 0);
			while (ctx.task.files[target] !== undefined)
				target++;
			return this.sys.dup3(ctx.task, fd, target, 0, ctx.complete.bind(ctx));
		}
		case F_GETFD:
			return ctx.complete(0);
		case F_SETFD:
			console.log('TODO: a-fcntl(SETFD)');
			break;
		case F_GETFL:
			console.log('TODO: a-fcntl(GETFL)');
			break;
		case F_SETFL:
			console.log('TODO: a-fcntl(SETFL)');
			break;
		case F_GETLK:
			console.log('TODO: a-fcntl(GETLK)');
			break;
		case F_SETLK:
			console.log('TODO: a-fcntl(SETLK)');
			break;
		case F_SETLKW:
			console.log('TODO: a-fcntl(SETLKW)');
			break;
		case F_GETOWN_EX:
			console.log('TODO: a-fcntl(GETOWN_EX)');
			break;
		case F_SETOWN:
			console.log('TODO: a-fcntl(SETOWN)');
			break;
		case F_GETOWN:
			console.log('TODO: a-fcntl(GETOWN)');
			break;
		default:
			console.log('TODO: unrecognized fctl64 cmd: ' + cmd);
		}

		ctx.complete(0);
	}

	exit(ctx: SyscallContext, code?: number): void {
		if (!code)
			code = 0;
		this.sys.exit(ctx.task, code);
	}

	chdir(ctx: SyscallContext, p: any): void {
		let s: string;
		if (p instanceof Uint8Array)
			s = utf8Slice(p, 0, p.length);
		else
			s = p;
		this.sys.chdir(ctx.task, s, ctx.complete.bind(ctx));
	}

	wait4(ctx: SyscallContext, pid: number, options: number): void {
		this.sys.wait4(ctx.task, pid, options, (pid: number, wstatus?: number, rusage: any = null) => {
			wstatus = wstatus|0;
			ctx.complete(pid, wstatus, rusage);
		});
	}

	getpid(ctx: SyscallContext): void {
		ctx.complete(0, this.sys.getpid(ctx.task));
	}

	getppid(ctx: SyscallContext): void {
		ctx.complete(0, this.sys.getppid(ctx.task));
	}

	getdents(ctx: SyscallContext, fd: number, length: number): void {
		let buf = new Uint8Array(length);
		this.sys.getdents(ctx.task, fd, buf, (err: number) => {
			if (err <= 0)
				buf = null;
			ctx.complete(err, buf);
		});
	}

	llseek(ctx: SyscallContext, fd: number, offhi: number, offlo: number, whence: number): void {
		this.sys.llseek(ctx.task, fd, offhi, offlo, whence, ctx.complete.bind(ctx));
	}

	socket(ctx: SyscallContext, domain: AF, type: SOCK, protocol: number): void {
		this.sys.socket(ctx.task, domain, type, protocol, ctx.complete.bind(ctx));
	}

	bind(ctx: SyscallContext, fd: number, sockAddr: Uint8Array): void {
		this.sys.bind(ctx.task, fd, sockAddr, ctx.complete.bind(ctx));
	}

	getsockname(ctx: SyscallContext, fd: number): void {
		let buf = new Uint8Array(marshal.socket.SockAddrInDef.length);
		this.sys.getsockname(ctx.task, fd, buf, (err: number, len: number): void => {
			ctx.complete(err, buf);
		});
	}

	getpeername(ctx: SyscallContext, fd: number): void {
		let buf = new Uint8Array(marshal.socket.SockAddrInDef.length);
		this.sys.getpeername(ctx.task, fd, buf, (err: number, len: number): void => {
			ctx.complete(err, buf);
		});
	}

	listen(ctx: SyscallContext, fd: number, backlog: number): void {
		this.sys.listen(ctx.task, fd, backlog, ctx.complete.bind(ctx));
	}

	accept(ctx: SyscallContext, fd: number, flags: number): void {
		flags = flags|0;
		let buf = new Uint8Array(marshal.socket.SockAddrInDef.length);
		this.sys.accept(ctx.task, fd, buf, flags, (newFD: number) => {
			if (newFD < 0)
				ctx.complete(newFD);
			else
				ctx.complete(undefined, newFD, buf);
		});
	}

	connect(ctx: SyscallContext, fd: number, sockAddr: Uint8Array): void {
		this.sys.connect(ctx.task, fd, sockAddr, ctx.complete.bind(ctx));
	}

	spawn(
		ctx: SyscallContext,
		icwd: Uint8Array|string,
		iname: Uint8Array|string,
		iargs: (Uint8Array|string)[],
		ienv: (Uint8Array|string)[],
		files: number[]): void {

		function toStr(buf: Uint8Array|number[]|string): string {
			if (typeof buf === 'string') {
				return <string>buf;
			} else if (buf instanceof Uint8Array || buf instanceof Array) {
				let len = buf.length;
				if (len > 0 && buf[len - 1] === 0)
					len--;
				return utf8Slice(buf, 0, len);
			}
			console.log('unreachable');
			return '';
		}
		let cwd = toStr(icwd);
		let name = toStr(iname);

		let args: string[] = iargs.map((x: Uint8Array|string): string => toStr(x));
		let env: string[] = ienv.map((x: Uint8Array|string): string => toStr(x));

		this.sys.spawn(ctx.task, cwd, name, args, env, files, ctx.complete.bind(ctx));
	}

	pread(ctx: SyscallContext, fd: number, len: number, pos: number): void {
		let abuf = new Uint8Array(len);

		// Synthetic files (our /proc devices) fill the plain
		// Uint8Array directly.  Going through a Buffer is not
		// reliable here: the bundled Buffer wraps its own storage,
		// so writes never reach the ArrayBuffer we send to the
		// process.
		let direct = (<any>ctx.task).files[fd];
		if (direct && typeof direct.fillBytes === 'function') {
			let n: number = direct.fillBytes(abuf);
			ctx.complete(0, n, abuf.subarray(0, n));
			return;
		}

		let buf = new Buffer(abuf.buffer);
		this.sys.pread(ctx.task, fd, buf, pos, (err: any, lenRead?: number) => {
			if (err) {
				if (typeof err !== 'number')
					err = -constants.EIO;
				return ctx.complete(err);
			}
			ctx.complete(0, lenRead, abuf.subarray(0, lenRead));
		});
	}

	pwrite(ctx: SyscallContext, fd: number, buf: Buffer|Uint8Array|string, pos: number): void {
		// synthetic files take the raw bytes: converting through a
		// Buffer loses them (see the pread fast path)
		let special = (<any>ctx.task).files[fd];
		if (special && typeof special.putBytes === 'function') {
			let ubuf: Uint8Array;
			if (buf instanceof Uint8Array)
				ubuf = <Uint8Array>buf;
			else if (typeof buf === 'string')
				ubuf = new Uint8Array(utf8ToBytes(<string>buf));
			else
				ubuf = new Uint8Array(0);
			let res = special.putBytes(ubuf);
			if (res === false) {
				ctx.complete(-constants.EINVAL);
				return;
			}
			ctx.complete(0, ubuf.length);
			return;
		}

		let bbuf: Buffer = null;
		if (typeof(buf) === 'string') {
			let ubuf = utf8ToBytes(<string>buf);
			bbuf = new Buffer(ubuf);
		} else if (!(buf instanceof Buffer) && (buf instanceof Uint8Array)) {
			// we need to slice the Uint8Array, because it
			// may represent a slice that is offset into a
			// larger parent ArrayBuffer.
			let ubuf = <Uint8Array>buf;
			// FIXME: I think this may be a BrowerFS quirk
			let abuf = ubuf.buffer.slice(ubuf.byteOffset, ubuf.byteOffset + ubuf.byteLength);
			bbuf = new Buffer(abuf);
		} else {
			bbuf = <Buffer>buf;
		}

		this.sys.pwrite(ctx.task, fd, bbuf, pos, (err: any, len?: number) => {
			if (err) {
				if (typeof err !== 'number')
					err = -constants.EIO;
				return ctx.complete(err);
			}
			ctx.complete(0, len);
		});
	}

	pipe2(ctx: SyscallContext, flags: number): void {
		this.sys.pipe2(ctx.task, flags, ctx.complete.bind(ctx));
	}

	getpriority(ctx: SyscallContext, which: number, who: number): void {
		this.sys.getpriority(ctx.task, which, who, ctx.complete.bind(ctx));
	}

	setpriority(ctx: SyscallContext, which: number, who: number, prio: number): void {
		this.sys.setpriority(ctx.task, which, who, prio, ctx.complete.bind(ctx));
	}

	// TODO: remove and use getdents in node.
	readdir(ctx: SyscallContext, path: any): void {
		let spath: string;
		if (path instanceof Uint8Array)
			spath = utf8Slice(path, 0, path.length);
		else
			spath = path;
		this.sys.readdir(ctx.task, spath, ctx.complete.bind(ctx));
	}

	rename(ctx: SyscallContext, oldName: any, newName: any): void {
		let sOldName: string;
		if (oldName instanceof Uint8Array)
			sOldName = utf8Slice(oldName, 0, oldName.length);
		else
			sOldName = oldName;

		let sNewName: string;
		if (newName instanceof Uint8Array)
			sNewName = utf8Slice(newName, 0, newName.length);
		else
			sNewName = newName;

		this.sys.rename(ctx.task, sOldName, sNewName, ctx.complete.bind(ctx));
	}

	open(ctx: SyscallContext, path: any, flags: any, mode: number): void {
		let sflags: string = flagsToString(flags);
		let spath: string;
		if (path instanceof Uint8Array)
			spath = utf8Slice(path, 0, path.length);
		else
			spath = path;

		this.sys.open(ctx.task, spath, sflags, mode, ctx.complete.bind(ctx));
	}

	dup(ctx: SyscallContext, fd1: number): void {
		this.sys.dup(ctx.task, fd1, ctx.complete.bind(ctx));
	}

	dup3(ctx: SyscallContext, fd1: number, fd2: number, opts: number): void {
		this.sys.dup3(ctx.task, fd1, fd2, opts, ctx.complete.bind(ctx));
	}

	unlink(ctx: SyscallContext, path: any): void {
		let spath: string;
		if (path instanceof Uint8Array)
			spath = utf8Slice(path, 0, path.length);
		else
			spath = path;
		this.sys.unlink(ctx.task, spath, (err: any) => {
			if (err && err.errno)
				ctx.complete(-err.errno);
			else if (err)
				ctx.complete(-1);
			else
				ctx.complete(0);
		});
	}

	utimes(ctx: SyscallContext, path: any, atimets: number, mtimets: number): void {
		let spath: string;
		if (path instanceof Uint8Array)
			spath = utf8Slice(path, 0, path.length);
		else
			spath = path;
		this.sys.utimes(ctx.task, spath, atimets, mtimets, ctx.complete.bind(ctx));
	}

	futimes(ctx: SyscallContext, fd: number, atimets: number, mtimets: number): void {
		this.sys.futimes(ctx.task, fd, atimets, mtimets, ctx.complete.bind(ctx));
	}

	rmdir(ctx: SyscallContext, path: any): void {
		let spath: string;
		if (path instanceof Uint8Array)
			spath = utf8Slice(path, 0, path.length);
		else
			spath = path;
		this.sys.rmdir(ctx.task, spath, ctx.complete.bind(ctx));
	}

	mkdir(ctx: SyscallContext, path: any, mode: number): void {
		let spath: string;
		if (path instanceof Uint8Array)
			spath = utf8Slice(path, 0, path.length);
		else
			spath = path;
		this.sys.mkdir(ctx.task, spath, mode, ctx.complete.bind(ctx));
	}

	close(ctx: SyscallContext, fd: number): void {
		this.sys.close(ctx.task, fd, ctx.complete.bind(ctx));
	}

	access(ctx: SyscallContext, path: any, flags: number): void {
		let spath: string;
		if (path instanceof Uint8Array)
			spath = utf8Slice(path, 0, path.length);
		else
			spath = path;
		this.sys.access(ctx.task, spath, flags, ctx.complete.bind(ctx));
	}

	fstat(ctx: SyscallContext, fd: number): void {
		let buf = new Uint8Array(marshal.fs.StatDef.length);
		this.sys.fstat(ctx.task, fd, buf, (err: number) => {
			if (err)
				ctx.complete(err, null);
			else
				ctx.complete(0, buf);
		});
	}

	lstat(ctx: SyscallContext, path: any): void {
		let buf = new Uint8Array(marshal.fs.StatDef.length);
		let spath: string;
		if (path instanceof Uint8Array)
			spath = utf8Slice(path, 0, path.length);
		else
			spath = path;

		this.sys.lstat(ctx.task, spath, buf, (err: number) => {
			if (err)
				ctx.complete(err);
			else
				ctx.complete(0, buf);
		});
	}

	stat(ctx: SyscallContext, path: any): void {
		let buf = new Uint8Array(marshal.fs.StatDef.length);
		let spath: string;
		if (path instanceof Uint8Array)
			spath = utf8Slice(path, 0, path.length);
		else
			spath = path;

		this.sys.stat(ctx.task, spath, buf, (err: number) => {
			if (err)
				ctx.complete(err);
			else
				ctx.complete(0, buf);
		});
	}

	readlink(ctx: SyscallContext, path: any): void {
		let spath: string;
		if (path instanceof Uint8Array)
			spath = utf8Slice(path, 0, path.length);
		else
			spath = path;
		this.sys.readlink(ctx.task, spath, ctx.complete.bind(ctx));
	}

	// chmod(2) and friends.  wasm programs reach them through the sync
	// table; the JS userland (node's fs binding) reaches them here.

	chmod(ctx: SyscallContext, path: any, mode: number): void {
		this.sys.chmod(ctx.task, pathString(path), mode, ctx.complete.bind(ctx));
	}

	fchmod(ctx: SyscallContext, fd: number, mode: number): void {
		this.sys.fchmod(ctx.task, fd, mode, ctx.complete.bind(ctx));
	}

	chown(ctx: SyscallContext, path: any, uid: number, gid: number): void {
		this.sys.chown(ctx.task, pathString(path), uid, gid, ctx.complete.bind(ctx));
	}

	fchown(ctx: SyscallContext, fd: number, uid: number, gid: number): void {
		this.sys.fchown(ctx.task, fd, uid, gid, ctx.complete.bind(ctx));
	}

	symlink(ctx: SyscallContext, target: any, path: any): void {
		this.sys.symlink(ctx.task, pathString(target), pathString(path), ctx.complete.bind(ctx));
	}

	link(ctx: SyscallContext, oldpath: any, newpath: any): void {
		this.sys.link(ctx.task, pathString(oldpath), pathString(newpath), ctx.complete.bind(ctx));
	}

	ioctl(ctx: SyscallContext, fd: number, request: number, argp: number, len: number, input?: Uint8Array): void {
		if (STRACE) console.log('[k] ioctl enter fd=' + fd + ' req=' + request + ' pid=' + ctx.task.pid);
		this.sys.ioctl(ctx.task, fd, request, argp, len, input, (err: number, data?: Uint8Array) => {
			if (STRACE) console.log('[k] ioctl done req=' + request + ' err=' + err);
			if (typeof data === 'undefined')
				ctx.complete(err);
			else
				ctx.complete(err, data);
		});
	}
}


export class Syscalls {
	kernel: Kernel;

	constructor(kernel: Kernel) {
		this.kernel = kernel;
	}

	// ---------------------------------------------------------- metadata
	//
	// Every path-taking syscall goes through canon(): it expands symbolic
	// links and checks that the caller may traverse the directories on the
	// way.  The modes and owners themselves come from kernel.fsmeta (see
	// fsmeta.ts), which is the only place they are stored.

	private meta(): FsMeta {
		return this.kernel.fsmeta;
	}

	/** Resolve `path` for `task`, or return the errno that stops it. */
	private canon(task: ITask, path: string, followLast: boolean): {path?: string, err?: number} {
		const cwd = task ? task.cwd : '/';
		const uid = task ? task.uid : DEFAULT_UID;
		const gid = task ? task.gid : DEFAULT_GID;
		const r = this.meta().resolvePath(cwd, path, followLast);
		if (r.err)
			return { err: r.err };
		if (this.meta().deniedTraverse(r.path, uid, gid, 1))
			return { err: -constants.EACCES };
		return { path: r.path };
	}

	/** Permission bits + owner of a path that is known not to be a link. */
	private permAt(path: string, isDir: boolean): {mode: number, uid: number, gid: number} {
		const o = this.meta().owner(path);
		return { mode: this.meta().modeOf(path, isDir), uid: o.uid, gid: o.gid };
	}

	/** Does `task` have `want` (R/W/X) on this path? */
	private mayAt(task: ITask, path: string, isDir: boolean, want: number): boolean {
		const p = this.permAt(path, isDir);
		return accessAllowed(p.mode, p.uid, p.gid,
			task ? task.uid : DEFAULT_UID, task ? task.gid : DEFAULT_GID, want);
	}

	/**
	 * The permission check for creating or removing an entry: POSIX asks
	 * for write and search permission on the *directory*, not the file.
	 */
	private mayDir(task: ITask, fullpath: string, want: number): number {
		const parent = fullpath.replace(/\/+$/, '').replace(/\/[^/]*$/, '') || '/';
		if (this.mayAt(task, parent, true, want))
			return 0;
		return -constants.EACCES;
	}

	/** Write a struct stat for `path` using the metadata table. */
	private fillStat(buf: Uint8Array, path: string, stats: any): void {
		const isDir = !!(stats && stats.isDirectory && stats.isDirectory());
		const o = this.meta().owner(path);
		writeStat(buf, {
			mode: this.meta().modeOf(path, isDir),
			size: (stats && stats.size) | 0,
			uid: o.uid,
			gid: o.gid,
			nlink: isDir ? 2 : 1,
			mtime: (stats && stats.mtime && stats.mtime.getTime) ? stats.mtime.getTime() : 0,
		});
	}

	private errnoOf(err: any): number {
		if (typeof err === 'number')
			return err < 0 ? err : -err;
		if (err && typeof err.errno === 'number')
			return -err.errno;
		return -1;
	}

	getcwd(task: ITask): string {
		return task.cwd;
	}

	personality(task: ITask, kind: number, heap: SharedArrayBuffer, off: number, cb: (err: any) => void): void {
		task.personality(kind, heap, off, cb);
	}

	fork(task: ITask, heap: ArrayBuffer, args: any, cb: (pid: number) => void): void {
		this.kernel.fork(<Task>task, heap, args, cb);
	}

	execve(task: ITask, path: string, args: string[], env: Environment, cb: (pid: number) => void): void {
		let fullpath = resolve(task.cwd, path);

		// FIXME: hack to work around unidentified GNU make issue
		if (!env['PATH'])
			env['PATH'] = '/usr/bin';

		task.exec(fullpath, args, env, (err: any, pid: number) => {
			let nerr = -EACCES;
			if (err && err.errno)
				nerr = -err.errno;
			// only complete if we don't have a pid. if we
			// DO have a new pid, it means exec succeeded
			// and we shouldn't try communicating with our
			// old, dead worker.
			if (!pid)
				cb(nerr);
		});
	}

	exit(task: ITask, code: number): void {
		code = code|0;
		this.kernel.exit(<Task>task, code);
	}

	kill(task: ITask, pid: number, sig: number, cb: (err: number) => void): void {
		this.kernel.deliverSignal(task, pid, sig, cb);
	}

	setpgid(task: ITask, pid: number, pgid: number, cb: (err: number) => void): void {
		this.kernel.setpgid(task, pid, pgid, cb);
	}

	getpgid(task: ITask, pid: number, cb: (err: number, pgid?: number) => void): void {
		this.kernel.getpgid(task, pid, cb);
	}

	getpgrp(task: ITask): number {
		return this.kernel.getpgrp(task);
	}

	chdir(task: ITask, path: string, cb: (err: number) => void): void {
		task.chdir(path, cb);
	}

	wait4(task: ITask, pid: number, options: number, cb: (pid: number, wstatus?: number, rusage?: any) => void): void {
		task.wait4(pid, options, cb);
	}

	getpid(task: ITask): number {
		return task.pid;
	}

	getppid(task: ITask): number {
		return task.parent ? task.parent.pid : 0;
	}

	getdents(task: ITask, fd: number, buf: Uint8Array, cb: (err: number) => void): void {
		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF);
			return;
		}
		if (!(file instanceof DirFile)) {
			cb(-constants.ENOTDIR);
			return;
		}
		let dir = <DirFile>file;
		dir.getdents(buf, cb);
	}

	llseek(task: ITask, fd: number, offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void {
		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF, undefined);
			return;
		}
		file.llseek(offhi, offlo, whence, cb);
	}

	socket(task: ITask, domain: AF, type: SOCK, protocol: number, cb: (err: number, fd?: number) => void): void {
		if (domain === AF.UNSPEC)
			domain = AF.INET;
		if (domain !== AF.INET && type !== SOCK.STREAM) {
			cb(-constants.EAFNOSUPPORT);
			return;
		}

		let f = new SocketFile(task);
		let fd = task.addFile(f);
		cb(0, fd);
	}

	bind(task: ITask, fd: number, sockAddr: Uint8Array, cb: (err: number) => void): void {
		let info: any = {};
		let view = new DataView(sockAddr.buffer, sockAddr.byteOffset, sockAddr.byteLength);
		let [_, err] = marshal.Unmarshal(info, view, 0, marshal.socket.SockAddrInDef);
		let addr: string = info.addr;
		let port: number = info.port;

		// FIXME: this hack
		if (port === 0) {
			console.log('port was zero -- changing to 8080');
			port = 8080;
		}
		// TODO: check family === SOCK.STREAM

		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF);
			return;
		}
		if (isSocket(file)) {
			this.kernel.bind(file, addr, port, cb);
			return;
		}

		return cb(-constants.ENOTSOCK);
	}

	getsockname(task: ITask, fd: number, buf: Uint8Array, cb: (err: number, len: number) => void): void {
		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF, -1);
			return;
		}
		if (isSocket(file)) {
			let remote = {family: SOCK.STREAM, port: file.port, addr: file.addr};
			let view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
			marshal.Marshal(view, 0, remote, marshal.socket.SockAddrInDef);
			cb(0, marshal.socket.SockAddrInDef.length);
			return;
		}

		return cb(-constants.ENOTSOCK, -1);
	}

	getpeername(task: ITask, fd: number, buf: Uint8Array, cb: (err: number, len: number) => void): void {
		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF, -1);
			return;
		}
		if (isSocket(file)) {
			if (!file.peer) {
				cb(-constants.ENOTCONN, -1);
			}
			let remote = {family: SOCK.STREAM, port: file.peer.port, addr: file.peer.addr};
			let view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
			marshal.Marshal(view, 0, remote, marshal.socket.SockAddrInDef);
			cb(0, marshal.socket.SockAddrInDef.length);
			return;
		}

		return cb(-constants.ENOTSOCK, -1);
	}

	listen(task: ITask, fd: number, backlog: number, cb: (err: number) => void): void {
		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF);
			return;
		}
		if (isSocket(file)) {
			file.listen((err: any) => {
				cb(err|0);

				// notify anyone who was waiting that
				// this socket is open for business.
				if (!err) {
					let cb = this.kernel.portWaiters[file.port];
					if (cb) {
						delete this.kernel.portWaiters[file.port];
						cb(file.port);
					}
				}
			});
			return;
		}

		return cb(-constants.ENOTSOCK);
	}

	accept(task: ITask, fd: number, buf: Uint8Array, flags: number, cb: (newFD: number) => void): void {
		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF);
			return;
		}
		if (isSocket(file)) {
			file.accept((err: number, s?: SocketFile, remoteAddr?: string, remotePort?: number) => {
				if (err) {
					cb(err);
					return;
				}

				let fd = task.addFile(s);

				if (remoteAddr === 'localhost')
					remoteAddr = '127.0.0.1';

				let view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
				marshal.Marshal(
					view,
					0,
					{family: 2, port: remotePort, addr: remoteAddr},
					marshal.socket.SockAddrInDef);

				cb(fd);
			});
			return;
		}

		return cb(-constants.ENOTSOCK);
	}

	connect(task: ITask, fd: number, sockAddr: Uint8Array, cb: ConnectCallback): void {
		let info: any = {};
		let view = new DataView(sockAddr.buffer, sockAddr.byteOffset, sockAddr.byteLength);
		let [_, err] = marshal.Unmarshal(info, view, 0, marshal.socket.SockAddrInDef);
		let addr: string = info.addr;
		let port: number = info.port;

		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF);
			return;
		}

		if (isSocket(file)) {
			file.connect(addr, port, (err: number) => {
				if (err)
					cb(err);

				// FIXME: to guarantee termination
				while (true) {
					let lPort = getRandomPort();
					if (this.kernel.ports[lPort])
						continue;
					file.port = lPort;
					file.addr = '127.0.0.1';
					break;
				}
				cb(0);
			});
			return;
		}

		return cb(-constants.ENOTSOCK);
	}

	spawn(
		task: ITask,
		cwd: string,
		path: string,
		args: string[],
		env: string[],
		files: number[],
		cb: (err: number, pid: number) => void): void {

		let fullpath = resolve(task.cwd, path);
		this.kernel.spawn(<Task>task, cwd, fullpath, args, env, files, cb);
	}

	pread(task: ITask, fd: number, buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF);
			return;
		}

		if (typeof pos !== 'number')
			pos = -1;
		pos = pos|0; // ensure integer

		file.read(buf, pos, cb);
	}

	pwrite(task: ITask, fd: number, buf: Buffer|Uint8Array, pos: number, cb: (err: any, len?: number) => void): void {
		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF);
			return;
		}

		// devices (ttys, /dev, /proc) take the bytes directly.  A Buffer
		// over a SharedArrayBuffer reads back as zeros, so the sync
		// syscall path hands over a plain Uint8Array instead.
		let device: any = file;
		if (typeof device.putBytes === 'function') {
			let u8 = (buf instanceof Uint8Array) ? <Uint8Array>buf : new Uint8Array(buf as any);
			if (device.putBytes(u8) === false) {
				cb(-constants.EINVAL);
				return;
			}
			cb(undefined, u8.length);
			return;
		}
		// pipes and regular files want a real Buffer; copy out of the
		// shared heap first (a view into it cannot be `.copy()`d later)
		if (!(buf instanceof Buffer)) {
			let u8 = <Uint8Array>buf;
			let ab = new ArrayBuffer(u8.byteLength);
			new Uint8Array(ab).set(u8);
			buf = new Buffer(ab);
		}

		if (typeof pos !== 'number')
			pos = -1;
		pos = pos|0; // ensure integer

		file.write(buf, pos, cb);
	}

	pipe2(task: ITask, flags: number, cb: (err: number, fd1: number, fd2: number) => void): void {
		let pipe = new Pipe();
		let n1 = task.addFile(new PipeFile(pipe));
		let n2 = task.addFile(new PipeFile(pipe));
		cb(0, n1, n2);
	}

	getpriority(task: ITask, which: number, who: number, cb: (err: number, p: number) => void): void {
		if (which !== 0 && who !== 0) {
			cb(-constants.EACCES, -1);
			return;
		}
		cb(0, task.priority);
	}

	setpriority(task: ITask, which: number, who: number, prio: number, cb: (err: number, p: number) => void): void {
		if (which !== 0 && who !== 0) {
			cb(-constants.EACCES, -1);
			return;
		}
		cb(0, task.setPriority(prio));
	}

	readdir(task: ITask, path: string, cb: (err: any, files: string[]) => void): void {
		let r = this.canon(task, path, true);
		if (r.err)
			return cb(r.err);
		let fullpath = r.path;
		if (!isSyntheticDir(fullpath) && fullpath !== '/proc' &&
			!procLookup(this.kernel.procEnv(), fullpath, task) && !isProcInfoPath(fullpath) &&
			!isProcTtyPath(fullpath) && !this.mayAt(task, fullpath, true, constants.R_OK)) {
			// listing needs read permission on the directory; search
			// permission was already checked by canon()
			return cb(-constants.EACCES);
		}
		if (fullpath === '/proc') {
			cb(undefined, procRootNames(this.kernel.procEnv()));
			return;
		}
		let pn = procLookup(this.kernel.procEnv(), fullpath, task);
		if (pn) {
			if (pn.names)
				cb(undefined, pn.names);
			else
				cb(-constants.ENOTDIR);
			return;
		}
		// kernel-owned directories (/dev, /proc, ...) are not on disk
		if (isSyntheticDir(fullpath)) {
			cb(undefined, virtualDirNames(fullpath));
			return;
		}
		this.kernel.fs.readdir(fullpath, (err: any, files: string[]) => {
			// /proc is synthetic and not on disk, so it has to be merged
			// into the root listing by hand
			if (!err && files && resolve('/', fullpath) === '/' && files.indexOf('proc') < 0)
				files = files.concat(['proc']).sort();
			cb(err, files);
		});
	}

	rename(task: ITask, relOldName: string, relNewName: string, cb: (err: number) => void): void {
		let a = this.canon(task, relOldName, false);
		if (a.err)
			return cb(a.err);
		let b = this.canon(task, relNewName, false);
		if (b.err)
			return cb(b.err);
		let oldName = a.path;
		let newName = b.path;
		let denied = this.mayDir(task, oldName, 3 /* W|X */) ||
			this.mayDir(task, newName, 3);
		if (denied) {
			cb(denied);
			return;
		}

		this.kernel.fs.rename(oldName, newName, (err: any) => {
			if (err && err.errno) {
				cb(-err.errno);
				return;
			} else if (err) {
				cb(-1);
				return;
			}
			// the table is keyed by path, so a rename moves the entries
			// of the file *and* of everything below it
			this.meta().removeTree(newName);
			this.meta().rename(oldName, newName);
			this.kernel.flushFsMeta();
			cb(0);
		});
	}

	open(task: ITask, path: string, flags: string, mode: number, cb: (err: number, fd: number) => void): void {
		let r = this.canon(task, path, true);
		if (r.err)
			return cb(r.err, -1);
		let fullpath = r.path;
		// FIXME: support CLOEXEC

		let f: IFile;

		if (fullpath === '/dev/zero') {
			// reads yield zeroes; writes are discarded
			f = new NullFile();
			let n = task.addFile(f);
			cb(0, n);
			return;
		}

		if (fullpath === '/dev/stdin' || fullpath === '/dev/stdout' || fullpath === '/dev/stderr') {
			let alias = { '/dev/stdin': 0, '/dev/stdout': 1, '/dev/stderr': 2 }[fullpath];
			let src = task.files[alias];
			if (!src) {
				cb(-constants.EBADF);
				return;
			}
			src.ref();
			let n = task.addFile(src);
			cb(0, n);
			return;
		}

		if (fullpath === '/dev/null') {
			f = new NullFile();
			let n = task.addFile(f);
			cb(0, n);
			return;
		}

		if (fullpath === '/dev/random' || fullpath === '/dev/urandom') {
			f = new RandomFile();
			let n = task.addFile(f);
			cb(0, n);
			return;
		}

		// directories the kernel owns (/dev, /proc, /proc/tty): listing
		// them must not fail just because they are not on disk
		if (isSyntheticDir(fullpath)) {
			f = new VirtualDirFile(fullpath);
			let n = task.addFile(f);
			cb(0, n);
			return;
		}

		// /proc/<file> and /proc/<pid>/*: the real procfs surface
		let pn = procLookup(this.kernel.procEnv(), fullpath, task);
		if (pn) {
			f = pn.names ? new ProcDirFile(pn.names) : new ProcFile(pn.content);
			let n = task.addFile(f);
			cb(0, n);
			return;
		}

		// /proc/ps and /proc/kill: the process table, for `ps`/`kill`
		if (isProcInfoPath(fullpath)) {
			if (fullpath === '/proc/ps') {
				f = new ProcPsFile(() => this.kernel.processListing());
			} else {
				f = new ProcKillFile((text: string) => this.kernel.killByText(text));
			}
			let n = task.addFile(f);
			cb(0, n);
			return;
		}

		// /proc/tty/*: the terminal's control surface (see procfs.ts).
		if (isProcTtyPath(fullpath)) {
			f = new ProcTtyFile(this.kernel.consoleOfTask(task).tty, fullpath.slice('/proc/tty/'.length));
			let n = task.addFile(f);
			cb(0, n);
			return;
		}

		// character devices that live in the kernel rather than in
		// the filesystem.  /dev/tty is the process's controlling
		// terminal; /dev/console and /dev/tty0 are aliases for the
		// browser's terminal; /dev/ttyS0 is the kernel log.
		if (fullpath === '/dev/ttyS0') {
			f = new SerialFile(this.kernel.klog, 0);
			let n = task.addFile(f);
			cb(0, n);
			return;
		}

		if (fullpath === '/dev/tty' || fullpath === '/dev/console' || fullpath === '/dev/tty0' ||
			/^\/dev\/tty[1-8]$/.test(fullpath)) {
			// /dev/tty is "my console"; the numbered ones are fixed,
			// like a real Linux virtual console
			let con = (fullpath === '/dev/tty')
				? this.kernel.consoleOfTask(task)
				: this.kernel.consoleByPath(fullpath);
			f = new TtyFile(con.tty, -1, () => task.pgid, () => task.pid);
			let n = task.addFile(f);
			cb(0, n);
			return;
		}

		this.openFile(task, fullpath, flags, mode, cb);
	}

	/**
	 * The part of open(2) that has to look at the mode bits: check access,
	 * then let the backing store open (or create) the file.  Creating needs
	 * write+search on the *directory*; an existing file needs whatever the
	 * flags ask for on the file itself.
	 */
	private openFile(task: ITask, fullpath: string, flags: string, mode: number,
	                 cb: (err: number, fd: number) => void): void {
		let f: IFile;
		const reading = /r/.test(flags) || /\+/.test(flags);
		const writing = /[wa]/.test(flags) || /\+/.test(flags);
		const creating = /[wa]/.test(flags);
		const mask = (task && typeof (<any>task).umask === 'number') ? (<any>task).umask : UMASK;

		this.kernel.fs.stat(fullpath, (serr: any, stats: any) => {
			// a successful stat means the file exists; a failed one plus a
			// creating flag means the open() below will bring it into
			// existence, and *then* it gets the caller's identity
			const fresh = !!serr;
			if (!serr && stats) {
				const isDir = !!(stats.isDirectory && stats.isDirectory());
				let need = 0;
				if (reading) need |= constants.R_OK;
				if (writing) need |= constants.W_OK;
				if (isDir) {
					if (writing)
						return cb(-constants.EISDIR, -1);
					// listing a directory needs read and search
					need |= 4 | 1;
				}
				if (!this.mayAt(task, fullpath, isDir, need))
					return cb(-constants.EACCES, -1);
			} else if (creating) {
				let denied = this.mayDir(task, fullpath, 3 /* W|X */);
				if (denied)
					return cb(denied, -1);
			} else {
				return cb(this.errnoOf(serr) || -constants.ENOENT, -1);
			}

			const perm = ((mode === undefined ? 0o666 : mode) & 0o7777) & ~mask;
			this.kernel.fs.open(fullpath, flags, perm, (err: any, fd: any) => {
				if (err && err.errno === EISDIR) {
					// TODO: update BrowserFS to open() dirs
					f = new DirFile(this.kernel, fullpath,
						(p: string, cb: any) => this.readdir(task, p, cb));
				} else if (!err) {
					let rf = new RegularFile(this.kernel, fd);
					rf.append = /a/.test(flags);
					rf.path = fullpath;
					f = rf;
					if (fresh && creating) {
						// the file is new: it belongs to whoever created it
						// and has the mode the caller asked for
						this.meta().setOwner(fullpath, task.uid, task.gid);
						this.meta().setMode(fullpath, perm, false);
						this.kernel.flushFsMeta();
					}
				} else {
					if (typeof err === 'number')
						cb(err, -1);
					else if (err && err.errno)
						cb(-err.errno, -1);
					else
						cb(-1, -1);
					return;
				}
				let n = task.addFile(f);
				cb(0, n);
			});
		});
	}

	dup(task: ITask, fd1: number, cb: (ret: number) => void): void {
		let origFile = task.files[fd1];
		if (!origFile) {
			cb(-constants.EBADF);
			return;
		}

		origFile.ref();

		let fd2 = task.allocFD();
		task.files[fd2] = origFile;

		cb(fd2);
	}

	dup3(task: ITask, fd1: number, fd2: number, opts: number, cb: (ret: number) => void): void {
		// only allowed values for option are 0 and O_CLOEXEC
		if (fd1 === fd2 || (opts & ~O_CLOEXEC)) {
			cb(-EINVAL);
			return;
		}
		let origFile = task.files[fd1];
		if (!origFile) {
			cb(-constants.EBADF);
			return;
		}

		let oldFile = task.files[fd2];
		if (oldFile) {
			oldFile.unref();
			oldFile = undefined;
		}

		origFile.ref();
		task.files[fd2] = origFile;

		cb(fd2);
	}

	unlink(task: ITask, path: string, cb: (err: any) => void): void {
		let r = this.canon(task, path, false);
		if (r.err)
			return cb(r.err);
		let fullpath = r.path;
		if (fullpath === '/')
			return cb(-constants.EBUSY);
		let denied = this.mayDir(task, fullpath, 3 /* W|X */);
		if (denied)
			return cb(denied);
		this.kernel.fs.unlink(fullpath, (err: any) => {
			if (!err) {
				this.meta().remove(fullpath);
				this.kernel.flushFsMeta();
			}
			cb(err);
		});
	}

	utimes(task: ITask, path: string, atimets: number, mtimets: number, cb: (err: any) => void): void {
		let r = this.canon(task, path, true);
		if (r.err)
			return cb(r.err);
		let fullpath = r.path;
		if (!this.mayAt(task, fullpath, false, constants.W_OK))
			return cb(-constants.EACCES);
		let atime = new Date(atimets*1000);
		let mtime = new Date(mtimets*1000);
		this.kernel.fs.utimes(fullpath, atime, mtime, cb);
	}

	futimes(task: ITask, fd: number, atimets: number, mtimets: number, cb: (err: any) => void): void {
		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF);
			return;
		}
		if (file instanceof Pipe) {
			console.log('TODO futimes: on pipe?');
			cb(-constants.ENOSYS);
			return;
		}
		let atime = new Date(atimets*1000);
		let mtime = new Date(mtimets*1000);
		this.kernel.fs.futimes(file, atime, mtime, cb);
	}

	rmdir(task: ITask, path: string, cb: (err: any) => void): void {
		let r = this.canon(task, path, false);
		if (r.err)
			return cb(r.err);
		let fullpath = r.path;
		if (this.meta().isLink(fullpath))
			return cb(-constants.ENOTDIR);
		let denied = this.mayDir(task, fullpath, 3 /* W|X */);
		if (denied)
			return cb(denied);
		this.kernel.fs.rmdir(fullpath, (err: any) => {
			if (!err) {
				this.meta().removeTree(fullpath);
				this.kernel.flushFsMeta();
			}
			cb(err);
		});
	}

	mkdir(task: ITask, path: string, mode: number, cb: (err: any) => void): void {
		let r = this.canon(task, path, false);
		if (r.err)
			return cb(r.err);
		let fullpath = r.path;
		let denied = this.mayDir(task, fullpath, 3 /* W|X */);
		if (denied)
			return cb(denied);
		// the JS userland used to drop the mode argument (see
		// scripts/patch-node.mjs); a missing one means 0777 like mkdir(2)
		let perm = ((mode === undefined ? 0o777 : mode) & 0o7777) &
			~((task && typeof (<any>task).umask === 'number') ? (<any>task).umask : UMASK);
		this.kernel.fs.mkdir(fullpath, perm, (err: any) => {
			if (err)
				return cb(err);
			// a directory created with the default mode needs no entry
			this.meta().setMode(fullpath, perm, true);
			this.meta().setOwner(fullpath, task.uid, task.gid);
			this.kernel.flushFsMeta();
			cb(0);
		});
	}

	close(task: ITask, fd: number, cb: (err: number) => void): void {
		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF);
			return;
		}

		task.files[fd] = undefined;

		file.unref();
		cb(0);
	}

	access(task: ITask, path: string, flags: number, cb: (err: number) => void): void {
		let r = this.canon(task, path, true);
		if (r.err)
			return cb(r.err);
		let fullpath = r.path;
		// kernel-owned nodes (/dev/zero, /proc/tty/size...) are always
		// there and always readable/writable
		if (isSyntheticDir(fullpath) || isDevicePath(fullpath) ||
			isProcTtyPath(fullpath) || isProcInfoPath(fullpath) || fullpath === '/proc') {
			return cb((flags & X_OK) ? -constants.EACCES : 0);
		}
		this.kernel.fs.stat(fullpath, (err: any, stats: any) => {
			if (err) {
				cb(-ENOENT);
				return;
			}

			if (flags === F_OK) {
				cb(F_OK);
				return;
			}

			// the real check: owner/group/other bits, and root's
			// execute-only restriction
			const isDir = !!(stats.isDirectory && stats.isDirectory());
			const p = this.permAt(fullpath, isDir);
			cb(accessAllowed(p.mode, p.uid, p.gid, task.uid, task.gid, flags & 7)
				? 0 : -constants.EACCES);
		});
	}

	fstat(task: ITask, fd: number, buf: Uint8Array, cb: (err: number) => void): void {
		let file = task.files[fd];
		if (!file) {
			cb(-constants.EBADF);
			return;
		}
		if (file instanceof VirtualDirFile) {
			writeStat(buf, { mode: 0o040755 });
			cb(0);
			return;
		}
		if (file instanceof TtyFile) {
			writeStat(buf, { mode: 0o020666, rdev: makeRdev(5, 0) });
			cb(0);
			return;
		}
		if (file instanceof ProcTtyFile || file instanceof ProcPsFile || file instanceof ProcKillFile) {
			writeProcStat(buf, file.byteLength());
			cb(0);
			return;
		}

		file.stat((err: any, stats: any) => {
			if (err && err.errno) {
				cb(-err.errno);
				return;
			} else if (err) {
				cb(-1);
				return;
			}

			// a handle opened through the filesystem knows its path, and
			// that is what the metadata table is keyed by
			if (file instanceof RegularFile && (<any>file).path) {
				this.fillStat(buf, (<any>file).path, stats);
				cb(0);
				return;
			}

			let view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
			marshal.Marshal(view, 0, stats, marshal.fs.StatDef);
			cb(0);
		});
	}

	lstat(task: ITask, path: string, buf: Uint8Array, cb: (err: number) => void): void {
		let r = this.canon(task, path, false);
		if (r.err)
			return cb(r.err);
		let fullpath = r.path;
		// a symlink is answered from the metadata: the backing store only
		// has the placeholder file
		if (this.meta().isLink(fullpath)) {
			let o = this.meta().owner(fullpath);
			writeStat(buf, {
				mode: constants.S_IFLNK | 0o777,
				size: this.meta().targetOf(fullpath).length,
				uid: o.uid,
				gid: o.gid,
			});
			cb(0);
			return;
		}
		this.kernel.fs.lstat(fullpath, (err: any, stats: any) => {
			if (err) {
				// nothing on disk: it may still be a kernel-owned node
				// (/dev/null, /proc, a process's status file), which
				// stat(2) knows about.  None of those can be a link.
				return this.stat(task, fullpath, buf, cb);
			}

			this.fillStat(buf, fullpath, stats);
			cb(0);
		});
	}

	stat(task: ITask, path: string, buf: Uint8Array, cb: (err: number) => any): void {
		let r = this.canon(task, path, true);
		if (r.err)
			return cb(r.err);
		let fullpath = r.path;
		let pn = procLookup(this.kernel.procEnv(), fullpath, task);
		if (pn) {
			if (pn.names) {
				writeStat(buf, { mode: 0o040555 });
			} else if (pn.symlink) {
				writeStat(buf, { mode: 0o120777, size: (pn.content || '').length });
			} else {
				writeStat(buf, { mode: 0o100444, size: (pn.content || '').length });
			}
			cb(0);
			return;
		}
		if (fullpath === '/proc') {
			writeStat(buf, { mode: 0o040555 });
			cb(0);
			return;
		}
		// synthetic files have no on-disk inode; answer for them
		// directly so that stat()-then-open() callers work
		if (isProcTtyPath(fullpath)) {
			writeProcStat(buf, new ProcTtyFile(this.kernel.tty, fullpath.slice('/proc/tty/'.length)).byteLength());
			cb(0);
			return;
		}
		if (isProcInfoPath(fullpath)) {
			writeProcStat(buf, 4096);
			cb(0);
			return;
		}
		if (isSyntheticDir(fullpath)) {
			writeStat(buf, { mode: 0o040755 });
			cb(0);
			return;
		}
		if (isDevicePath(fullpath)) {
			let dev = deviceNumbers(fullpath);
			writeStat(buf, { mode: 0o020666, rdev: makeRdev(dev[0], dev[1]) });
			cb(0);
			return;
		}
		this.kernel.fs.stat(fullpath, (err: any, stats: any) => {
			if (err && err.errno) {
				cb(-err.errno);
				return;
			} else if (err) {
				cb(-1);
				return;
			}

			this.fillStat(buf, fullpath, stats);
			cb(0);
		});
	}

	readlink(task: ITask, path: string, cb: (err: number, buf?: Uint8Array) => any): void {
		let r = this.canon(task, path, false);
		if (r.err)
			return cb(r.err);
		let fullpath = r.path;
		// /proc/<pid>/cwd and /exe are symlinks the kernel synthesises:
		// their target is the process's cwd / executable, not a stored path
		let pn = procLookup(this.kernel.procEnv(), fullpath, task);
		if (pn && pn.symlink)
			return cb(0, utf8ToBytes(String(pn.content || '').replace(/\s+$/, '')));
		let target = this.meta().targetOf(fullpath);
		if (target === null) {
			// Nothing in the backing store is a link: every link this
			// system has was made through symlink(2) and lives in the
			// metadata table.  EINVAL is what POSIX says for "not a
			// symbolic link".
			return cb(-constants.EINVAL);
		}
		cb(0, utf8ToBytes(target));
	}

	/**
	 * chmod(2).  Follows symlinks (they always carry their own 0777), and
	 * only the owner or root may change a mode -- the same rule a real
	 * kernel applies.
	 */
	chmod(task: ITask, path: string, mode: number, cb: (err: number) => void): void {
		let r = this.canon(task, path, true);
		if (r.err)
			return cb(r.err);
		let fullpath = r.path;
		if (isSyntheticDir(fullpath) || isDevicePath(fullpath) || fullpath === '/proc' ||
			isProcTtyPath(fullpath) || isProcInfoPath(fullpath))
			return cb(-constants.EPERM);
		this.kernel.fs.stat(fullpath, (err: any, stats: any) => {
			if (err)
				return cb(this.errnoOf(err));
			const isDir = !!(stats.isDirectory && stats.isDirectory());
			const owner = this.meta().owner(fullpath);
			if (task.uid !== 0 && task.uid !== owner.uid)
				return cb(-constants.EPERM);
			this.meta().setMode(fullpath, mode, isDir);
			this.kernel.flushFsMeta();
			cb(0);
		});
	}

	fchmod(task: ITask, fd: number, mode: number, cb: (err: number) => void): void {
		let file = task.files[fd];
		if (!file)
			return cb(-constants.EBADF);
		if (!(file instanceof RegularFile) || !(<any>file).path)
			return cb(-constants.EINVAL);
		return this.chmod(task, (<any>file).path, mode, cb);
	}

	chown(task: ITask, path: string, uid: number, gid: number, cb: (err: number) => void): void {
		let r = this.canon(task, path, true);
		if (r.err)
			return cb(r.err);
		if (task.uid !== 0)
			return cb(-constants.EPERM);
		let fullpath = r.path;
		this.kernel.fs.stat(fullpath, (err: any, stats: any) => {
			if (err)
				return cb(this.errnoOf(err));
			const owner = this.meta().owner(fullpath);
			this.meta().setOwner(fullpath,
				(uid === undefined || uid < 0) ? owner.uid : uid,
				(gid === undefined || gid < 0) ? owner.gid : gid);
			this.kernel.flushFsMeta();
			cb(0);
		});
	}

	fchown(task: ITask, fd: number, uid: number, gid: number, cb: (err: number) => void): void {
		let file = task.files[fd];
		if (!file)
			return cb(-constants.EBADF);
		if (!(file instanceof RegularFile) || !(<any>file).path)
			return cb(-constants.EINVAL);
		return this.chown(task, (<any>file).path, uid, gid, cb);
	}

	/**
	 * symlink(2).  The target is not resolved (it may dangle, that is a
	 * valid link), but the new name's directory must be writable.  The
	 * placeholder file the link lives on carries the target as its
	 * contents so that a lost metadata table degrades to "a file that
	 * says where it points" instead of nothing at all.
	 */
	symlink(task: ITask, target: string, newpath: string, cb: (err: number) => void): void {
		if (!target || !target.length)
			return cb(-constants.ENOENT);
		let r = this.canon(task, newpath, false);
		if (r.err)
			return cb(r.err);
		let fullpath = r.path;
		let denied = this.mayDir(task, fullpath, 3 /* W|X */);
		if (denied)
			return cb(denied);
		this.kernel.fs.stat(fullpath, (serr: any) => {
			if (!serr)
				return cb(-constants.EEXIST);
			this.kernel.fs.writeFile(fullpath, target, (werr: any) => {
				if (werr)
					return cb(this.errnoOf(werr));
				this.meta().createLink(fullpath, target, task.uid, task.gid);
				this.kernel.flushFsMeta();
				cb(0);
			});
		});
	}

	/** hard links need two directory entries for one inode: not here */
	link(task: ITask, oldpath: string, newpath: string, cb: (err: number) => void): void {
		cb(-constants.EPERM);
	}

	// TTY ioctls are answered by the device; everything else gets
	// ENOTTY like a real kernel would.  `argp`/`len` describe a
	// buffer in the calling process that the reply is copied into
	// (see scripts/patch-dash.mjs for the userland half).
	/**
	 * DSIX extension used by wasm programs: WASI has no ioctl(2), so a
	 * program that needs a raw terminal (a REPL) asks for it here.
	 * flags: bit0 icanon, bit1 echo, bit2 isig (1 = keep the mode).
	 */
	ttyMode(task: ITask, fd: number, flags: number, cb: (err: number) => void): void {
		let f: IFile = task.files[fd];
		if (!f)
			return cb(-constants.EBADF);
		if (!isTtyFile(f))
			return cb(-ENOTTY);
		(<TtyFile>f).tty.setModes(!!(flags & 1), !!(flags & 2), !!(flags & 4));
		task.ttyRawMode = !(flags & 1);
		cb(0);
	}

	ioctl(task: ITask, fd: number, request: number, argp: number, len: number,
	      input: Uint8Array | undefined,
	      cb: (err: number, data?: Uint8Array) => void): void {
		let f: IFile = task.files[fd];
		if (!f) {
			if (DEBUG_IOCTL)
				console.warn('[k] ioctl EBADF fd=' + fd + ' req=' + request + ' task=' + task.pid);
			return cb(-constants.EBADF);
		}
		if (!isTtyFile(f)) {
			if (DEBUG_IOCTL)
				console.warn('[k] ioctl ENOTTY fd=' + fd + ' req=' + request + ' type=' + (f && f.constructor && f.constructor.name));
			return cb(-ENOTTY);
		}

		let tty: Tty = f.tty;

		switch (request) {
			case TCGETS:
			case TCSETS:
			case TCSETSW:
			case TCSETSF: {
				// termios: a real kernel would honor TCSETS; we
				// keep the fixed defaults dash cares about
				if (request === TCGETS) {
					let b = new Uint8Array(TERMIOS_BYTES);
					tty.fillTermios(new DataView(b.buffer), 0);
					return cb(0, b);
				}
				return cb(0);
			}
			case TIOCGPGRP: {
				// the foreground process group; must match what
				// getpgrp(2) reports inside the process or dash
				// will consider itself a background job
				let b = new Uint8Array(4);
				new DataView(b.buffer).setInt32(0, tty.pgrp, true);
				return cb(0, b);
			}
			case TIOCSPGRP: {
				// dash tells us which process group owns the
				// terminal; remember it so ^C/^Z hit the right group
				if (input && input.length >= 4) {
					let v = new DataView(input.buffer, input.byteOffset, input.byteLength).getInt32(0, true);
					tty.pgrp = v;
					(<Kernel>this.kernel).setForegroundPgrp(tty, v);
				}
				return cb(0);
			}
			case TIOCGWINSZ: {
				let b = new Uint8Array(8);
				tty.fillWinsize(new DataView(b.buffer), 0);
				return cb(0, b);
			}
			case TIOCSWINSZ: {
				return cb(0);
			}
			case FIONREAD: {
				let b = new Uint8Array(4);
				new DataView(b.buffer).setInt32(0, tty.availableBytes(), true);
				return cb(0, b);
			}
			default:
				return cb(0);
		}
	}
}


/** Split a command line the way system(3) does: shell metacharacters
 *  (or an env assignment) mean we hand the whole thing to /bin/sh -c. */
function parseCommand(cmd: string): string[] {
	let splitParts: string[] = cmd.split(' ');
	let parts: string[];
	// only check for an = in the first part of a command,
	// it is fine otherwise (like setting --option=value)
	if (cmd.match(/[|><&;$`*?~()]/) || splitParts[0].match(/[=]/)) {
		parts = ['/bin/sh', '-c', cmd];
	} else {
		parts = splitParts.filter((s) => s !== '');
	}
	if (parts[0][0] !== '/' && parts[0][0] !== '.')
		parts[0] = '/usr/bin/' + parts[0];
	return parts;
}

function defaultEnvironment(): string[] {
	// FIXME: figure out what else we want in the default environment
	return [
		'PWD=/',
		'GOPATH=/',
		'PERL_DESTRUCT_LEVEL=2',
		'USER=browsix',
		'HOSTNAME=browsix',
		'TERM=xterm-256color',
		'PATH=/usr/local/bin:/usr/bin:/bin',
		'LANG=en_US.UTF-8',
		'LC_ALL=en_US.UTF-8',
		'HOME=/home/browsix',
	];
}

/** One virtual console: a terminal, its line editor and its job control. */
export interface Console {
	id: number;
	tty: Tty;
	editor: LineEditor;
	// the interactive shell on this console, if any
	shellPid: number;
	// the process group that currently owns the terminal
	fgPid: number;
	// liveness watchdog bookkeeping (see checkLiveness)
	wedgedSince: number;
	// closed by the front-end: the slot can be reused, ids stay stable
	dead?: boolean;
}

export class Kernel implements IKernel {
	fs: any; // FIXME

	nCPUs: number;
	runQueues: ITask[][];
	outstanding: number;

	// controls whether we should delay the initialization message
	// sent to a worker, in order to aide debugging & stepping
	// through Web Worker execution.
	debug: boolean = DEBUG;

	// TODO: make this private
	portWaiters: {[port: number]: Function} = {};

	syscallsCommon: Syscalls;

	// TODO: this should be per-protocol, i.e. separate for TCP
	// and UDP
	ports: {[port: number]: SocketFile} = {};

	private tasks: {[pid: number]: Task} = {};
	private taskIdSeq: number = 0;

	private syscalls: AsyncSyscalls;

	// virtual consoles: each one is a terminal (line discipline, window
	// size), a shell, and a foreground process group.  A task belongs to
	// exactly one of them (Task.console), and /dev/tty resolves to it.
	consoles: Console[] = [];

	// serial console: everything the kernel wants to say, ring-buffered
	// for /dev/ttyS0 and for the log tab in the front-end
	klog: KernelLog = new KernelLog();

	// how much of the ring the front-end has already shown
	private serialShown: number = 0;

	// console 0 is the one every legacy path still means
	get tty(): Tty { return this.consoles[0].tty; }
	get editor(): LineEditor { return this.consoles[0].editor; }
	get ttyFgPid(): number { return this.consoles[0].fgPid; }
	set ttyFgPid(v: number) { this.consoles[0].fgPid = v; }
	get ttyShellPid(): number { return this.consoles[0].shellPid; }
	set ttyShellPid(v: number) { this.consoles[0].shellPid = v; }

	private commandCache: string[] = null;

	// --- liveness watchdog -------------------------------------
	//
	// An emterpreted process can wedge inside its own runtime (we
	// have one reproducible case: dash's error path after a failed
	// wait4 leaves the interpreter parked, still "Running" but never
	// touching the tty again).  Since such a process is a black box,
	// detect the symptom -- user input queued with nobody reading it
	// -- and reap the process so the session can recover.
	watchdogTimer: any = null;
	// /proc needs a clock and the next pid
	bootTime: number = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
	lastPid: number = 1;

	// permission bits, owners and symbolic links (see fsmeta.ts).  The
	// backing filesystems only store bytes, so this table is the
	// authority for everything `ls -l` and access(2) care about.
	fsmeta: FsMeta = new FsMeta();

	// persistence of the writable layer (see persist.ts)
	writableFs: any = null;
	persistDirty: boolean = false;
	persistTimer: any = null;
	persistSaving: boolean = false;
	lastMirrorAt: number = 0;
	/** the localStorage mirror cannot hold the tree any more */
	mirrorDisabled: boolean = false;
	wedgedSince: number = 0;
	onWedged: (pid: number) => void = null;

	constructor(fs: any, nCPUs: number, args: BootArgs) {
		this.outstanding = 0;
		this.nCPUs = nCPUs;
		this.fs = fs;
		this.klog.setBootTime(this.bootTime);
		this.klog.line('DSIX kernel ' + (typeof __BROWSIX_RELEASE__ !== 'undefined' ? __BROWSIX_RELEASE__ : '') +
			' booting, ' + nCPUs + ' cpu(s)');
		this.createConsole();
		this.syscallsCommon = new Syscalls(this);
		this.syscalls = new AsyncSyscalls(this.syscallsCommon);
		this.runQueues = [];
		// initialize all run queues to empty arrays.
		for (let i = PRIO_MIN; i < PRIO_MAX; i++) {
			this.runQueues[i - PRIO_MIN] = [];
		}
		this.startWatchdog();
	}

	/**
	 * Build a virtual console: a tty, its line editor and the job-control
	 * bookkeeping that goes with them.  Console 0 exists from boot; the
	 * front-end asks for more when the user opens a tab.
	 */
	createConsole(rows: number = 24, cols: number = 80): number {
		let id = this.consoles.length;
		for (let i = 1; i < this.consoles.length; i++)
			if (this.consoles[i] && this.consoles[i].dead) { id = i; break; }
		let tty: Tty = new Tty({
			rows: rows,
			cols: cols,
			onSignal: (sig: number) => { this.signalForeground(tty, sig); },
		});
		tty.consoleId = id;
		// dash's compiled-in PROCINFO.pgid is 42 and its setjobctl()
		// loops on `tcgetpgrp() != getpgrp()`, so the terminal must start
		// out agreeing with it; the first setpgid(2) replaces this with a
		// real process group.
		tty.pgrp = BOOTSTRAP_PGRP;
		const consoleId = id;
		const editor = new LineEditor({
			write: (s: string) => tty.writeEditor(s),
			prompt: () => tty.lastLineText,
			cols: () => tty.cols,
			complete: (prefix: string) => this.completeWord(prefix),
			submit: (line: string) => this.submitLine(consoleId, line),
			interrupt: () => {
				const c = this.consoles[consoleId];
				if (c.shellPid && c.shellPid in this.tasks)
					this.signalForeground(c.tty, 2 /* SIGINT */);
				else
					c.tty.submitEditedLine('');
			},
			eof: () => tty.submitEof(),
			suspend: () => this.signalForeground(tty, 20 /* SIGTSTP */),
		}, this.loadHistory());
		this.consoles[id] = {
			id: id, tty: tty, editor: editor,
			shellPid: 0, fgPid: 0, wedgedSince: 0,
		};
		return id;
	}

	/** The console a tty belongs to (console 0 if it is unknown). */
	private consoleOfTty(tty: Tty): Console {
		let id = (tty && tty.consoleId !== undefined) ? tty.consoleId : 0;
		let c = this.consoles[id];
		return (c && !c.dead) ? c : this.consoles[0];
	}

	/** The console a process is attached to (inherited from its parent). */
	consoleOfTask(task: any): Console {
		let id = (task && task.console !== undefined) ? task.console : 0;
		let c = this.consoles[id];
		return (c && !c.dead) ? c : this.consoles[0];
	}

	/** A line was accepted by a console's line editor. */
	private submitLine(consoleId: number, line: string): void {
		const c = this.consoles[consoleId];
		const tty = c.tty;
		this.rememberCommand(consoleId, line);

		// dash's `exit` builtin runs inside the command execution context,
		// where its _exit() path deadlocks the emterpreter.  The EOF path
		// (^D) is fine, so a bare `exit` is turned into EOF; `exit N` is
		// still handed to the shell with a fallback that enforces the
		// status.
		let m = /^\s*(exit|logout)\s*(?:([0-9]+))?\s*$/.exec(line);
		if (m && c.fgPid && (<any>globalThis).__EXIT_DEBUG) {
			let t = this.tasks[c.fgPid];
			console.log('[k] exit line: fg=' + c.fgPid + ' exe=' + (t && t.exePath) +
				' state=' + (t && t.state) + ' shellIsReading=' + this.shellIsReading(c));
		}
		if (m && this.shellIsReading(c)) {
			let code = (m[2] === undefined) ? 0 : parseInt(m[2], 10);
			let t = this.innermostShell(c);
			if (t) {
				tty.clearInput();
				this.exit(t, code);
				return;
			}
		}

		tty.submitEditedLine(line);
	}

	private startWatchdog(): void {
		if (typeof setInterval === 'undefined')
			return;
		this.watchdogTimer = setInterval(() => this.checkLiveness(), 500);
	}

	/**
	 * A foreground process that has terminal input waiting but no
	 * pending reader for several ticks is not coming back.
	 */
	private checkLiveness(): void {
		for (let ci = 0; ci < this.consoles.length; ci++)
			this.checkConsoleLiveness(this.consoles[ci]);
	}

	private checkConsoleLiveness(c: Console): void {
		let pid = c.shellPid;
		if (!pid || !(pid in this.tasks))
			return;
		let task = this.tasks[pid];
		if (task.state === TaskState.Zombie) {
			c.wedgedSince = 0;
			return;
		}
		// only when the shell itself owns the terminal: if a job is
		// running, it may legitimately ignore the tty for a while
		let noReader = !c.tty.hasPendingRead();
		let starving = c.tty.queuedBytes > 0 && noReader && c.fgPid === pid;

		if (!starving) {
			c.wedgedSince = 0;
			return;
		}
		if (!c.wedgedSince) {
			c.wedgedSince = now();
			return;
		}
		if (now() - c.wedgedSince < 2500)
			return;

		console.error('[kernel] process ' + pid + ' on console ' + c.id + ' is wedged; reaping it');
		c.wedgedSince = 0;
		let notify = this.onWedged;
		this.exit(task, -constants.SIGKILL);
		if (notify)
			notify(pid);
	}

	once(event: string, cb: Function): any {
		let parts = event.split(':');
		if (parts.length !== 2 || parts[0] !== 'port')
			return 'only supported event is currently port';

		let port = parseInt(parts[1], 10);
		if (!(port >= 1 && port < (2<<14)))
			return 'invalid port: ' + port;

		this.portWaiters[port] = cb;
	}

	// ---- terminal (tty) control surface ------------------------
	//
	// The front-end calls attachTerminal() with a sink that receives
	// everything processes write to the tty, then input() with raw
	// keyboard bytes, and resize() when the viewport changes.

	// ---- /proc ------------------------------------------------

	/** What proc.ts needs to describe the system. */
	procEnv(): ProcEnv {
		return {
			tasks: this.tasks,
			tty: this.tty,
			bootTime: this.bootTime,
			release: __BROWSIX_RELEASE__,
			releaseTime: __BROWSIX_RELEASE_TIME__,
			nextPid: this.lastPid,
			stateName: (state: number) => taskStateName(state),
		};
	}

	// ---- writable-layer persistence ---------------------------

	/** Start the periodic snapshot timer (called once the fs is mounted). */
	startPersistence(): void {
		if (this.persistTimer === null && typeof setInterval !== 'undefined')
			this.persistTimer = setInterval(() => this.flushPersist(), 400);
	}

	/**
	 * Read the permission/link table out of the image.  Called once, before
	 * the console starts, so that the very first `ls -l` is already right.
	 */
	loadFsMeta(cb: () => void): void {
		this.fs.readFile(META_PATH, 'utf-8', (err: any, text: any) => {
			if (err || text === undefined || text === null) {
				// No table: either a brand new image (the build always
				// writes one) or an old snapshot restored into a newer
				// kernel.  Fall back to the only rule that keeps the
				// system usable: programs in the bin directories are
				// executable, everything else is not.
				this.fsmeta.legacy = true;
				this.klog.line('fs: no ' + META_PATH + ', using default modes');
			} else {
				this.fsmeta.legacy = false;
				this.fsmeta.load(String(text));
				this.klog.line('fs: ' + this.fsmeta.paths().length + ' metadata entries');
			}
			cb();
		});
	}

	/** Write the table back when it changed.  Cheap when it did not. */
	flushFsMeta(): void {
		if (!this.fsmeta.dirty)
			return;
		this.fsmeta.dirty = false;
		const text = this.fsmeta.toJSON();
		// Synchronous when the backing store allows it: the snapshot that
		// this call is usually part of walks the tree right afterwards, and
		// an async write would land after the walk and be lost.
		try {
			this.fs.writeFileSync(META_PATH, text);
			this.markPersistDirty();
			return;
		} catch (e) { /* fall through to the async path */ }
		this.fs.writeFile(META_PATH, text, (err: any) => {
			if (err) {
				this.fsmeta.dirty = true;
				return;
			}
			this.markPersistDirty();
		});
	}

	markPersistDirty(): void {
		this.persistDirty = true;
	}

	/**
	 * Refresh the synchronous mirror.  pagehide is unreliable and an async
	 * IndexedDB write never finishes during unload, so this is what keeps
	 * a reload-from-now from losing the last write.  Throttled: the walk
	 * is cheap but not free.
	 */
	private scheduleMirror(): void {
		// Once the writable layer outgrows the localStorage budget (a
		// package is enough) there is nothing to mirror: leave the dirty
		// flag set for the IndexedDB timer instead of walking megabytes on
		// every write.
		if (this.mirrorDisabled)
			return;
		const t = now();
		if (t - this.lastMirrorAt < 100)
			return;
		this.lastMirrorAt = t;
		const run = (): void => this.flushPersistSync();
		if (typeof setTimeout !== 'undefined')
			setTimeout(run, 25);   // let the fs write land first
		else
			run();
	}

	/**
	 * Synchronous snapshot for pagehide/beforeunload: only the localStorage
	 * mirror is written, because an async IndexedDB transaction would not
	 * finish before the page goes away.
	 */
	flushPersistSync(): void {
		if (!this.fs)
			return;
		try {
			const wrote = saveLocal(collect(this.fs));
			// Only a mirror that was actually written makes the snapshot
			// current.  Clearing the flag after a failed save used to drop
			// every later IndexedDB flush, which is exactly how an
			// installed package could vanish on reload.
			if (wrote)
				this.persistDirty = false;
			else
				this.mirrorDisabled = true;
		} catch (e) {
			console.warn('[persist] sync flush failed:', e);
		}
	}

	/** Snapshot the writable layer into IndexedDB (debounced). */
	flushPersist(cb?: (err?: any) => void): void {
		// the metadata table lives in the writable layer too, so it has to
		// be written before the tree is walked
		this.flushFsMeta();
		if (!this.persistDirty || this.persistSaving) {
			if (cb)
				cb();
			return;
		}
		this.persistSaving = true;
		this.persistDirty = false;
		const started = now();
		saveTree(this.fs, (err?: any) => {
			this.persistSaving = false;
			if (err) {
				this.persistDirty = true;
				console.warn('[persist] save failed:', err);
			} else {
				const took = now() - started;
				// a slow snapshot is why a reload can lose the last write
				if (took > 250)
					console.warn('[persist] slow snapshot: ' + Math.round(took) + ' ms');
			}
			if (cb)
				cb(err);
		});
	}

	/** Replay the saved tree into the writable layer (call before the shell). */
	restorePersist(cb?: (err?: any, n?: number) => void): void {
		const done = cb || function(): void {};
		loadTree(this.fs, (err?: any, n?: number) => {
			if (err)
				console.warn('[persist] restore failed:', err);
			else if (n)
				console.log('[persist] restored ' + n + ' entries');
			// the snapshot carries its own fsmeta.json, and it is newer than
			// the image's copy: reload it now or every chmod/ln -s the last
			// session made would be lost
			this.loadFsMeta(() => done(err, n));
		});
	}

	clearPersisted(cb?: (err?: any) => void): void {
		this.persistDirty = false;
		clearTree(cb || function(): void {});
	}

	/**
	 * Close a virtual console: every process that lives on it gets SIGHUP,
	 * its tty sink is detached and the slot is marked reusable.  Console 0
	 * is the session the page boots into and cannot be closed.
	 */
	closeConsole(id: number): boolean {
		if (id <= 0)
			return false;
		let c = this.consoles[id];
		if (!c || c.dead)
			return false;
		let pids = Object.keys(this.tasks).map((k) => parseInt(k, 10));
		for (let i = 0; i < pids.length; i++) {
			let t = this.tasks[pids[i]];
			if (t && t.state !== TaskState.Zombie && this.consoleOfTask(t) === c)
				this.exit(t, -1);
		}
		c.tty.setSink({ onWrite: () => { } } as TtyOptions);
		c.shellPid = 0;
		c.fgPid = 0;
		c.dead = true;
		this.klog.line('console ' + id + ' closed');
		return true;
	}

	/** The console behind a /dev path (console 0 when the number is unknown). */
	consoleByPath(path: string): Console {
		let m = /^\/dev\/tty([0-8])$/.exec(path);
		if (!m)
			return this.consoles[0];
		let id = parseInt(m[1], 10);
		return this.consoles[id] || this.consoles[0];
	}

	attachTerminal(opts: TtyOptions): void {
		this.attachConsole(0, opts);
	}

	/** Attach a sink to one console's tty. */
	attachConsole(id: number, opts: TtyOptions): void {
		let c = this.consoles[id];
		if (!c)
			return;
		c.tty.setSink(opts);
		this.klog.line('console ' + id + ' attached (' + c.tty.cols + 'x' + c.tty.rows + ')');
	}

	/** New serial-console bytes for the front-end's log tab. */
	serialRead(max: number = 8192): string {
		let got = this.klog.read(this.serialShown, max);
		this.serialShown = got.next;
		return got.data;
	}

	/** Raw keyboard bytes (UTF-8 encoded by the caller). */
	input(data: string | Uint8Array): void {
		this.inputConsole(0, data);
	}

	/** Keyboard bytes for one virtual console. */
	inputConsole(id: number, data: string | Uint8Array): void {
		let c = this.consoles[id];
		if (c)
			c.tty.input(data);
	}

	/** Text injected from the page (Chinese input box, paste) as one chunk. */
	pasteConsole(id: number, text: string): void {
		let c = this.consoles[id];
		if (c)
			c.tty.paste(text);
	}

	resizeTerminal(cols: number, rows: number): void {
		this.resizeConsole(0, cols, rows);
	}

	resizeConsole(id: number, cols: number, rows: number): void {
		let c = this.consoles[id];
		if (!c)
			return;
		let changed = (c.tty.cols !== cols || c.tty.rows !== rows);
		c.tty.resize(cols, rows);
		if (!changed)
			return;
		// programs that query the window size (and full-screen tools)
		// expect SIGWINCH when it changes
		let targets: number[] = [];
		if (c.fgPid && c.fgPid in this.tasks)
			targets.push(c.fgPid);
		if (c.shellPid && c.shellPid !== c.fgPid && c.shellPid in this.tasks)
			targets.push(c.shellPid);
		for (let i = 0; i < targets.length; i++)
			this.signal(targets[i], 28 /* SIGWINCH */, () => {});
	}

	/** After ^C, kill whatever in the group survived (busy loop etc). */
	private armGroupInterruptFallback(pgid: number, sig: number): void {
		setTimeout(() => {
			let ids = Object.keys(this.tasks).map((k) => parseInt(k, 10));
			for (let i = 0; i < ids.length; i++) {
				let t = this.tasks[ids[i]];
				if (!t || t.pgid !== pgid)
					continue;
				if (t.state === TaskState.Zombie || t.state === TaskState.Stopped)
					continue;
				if (sig === constants.SIGINT && t.sigintAck)
					continue;    // it took the interrupt itself
				this.exit(t, -sig);
			}
		}, 400);
	}

	/** ^C has to stop a busy loop too: kill it if it ignores the signal. */
	private armInterruptFallback(task: Task, sig: number): void {
		if (sig !== 2 && sig !== 3)
			return;
		let pid = task.pid;
		setTimeout(() => {
			let t = this.tasks[pid];
			if (t && (t.state === TaskState.Zombie || t.state === TaskState.Stopped))
				return;
			if (t)
				this.exit(t, -sig);
		}, 400);
	}

	// ---- signals and job control ------------------------------

	/** Stop/continue/signal every member of a process group. */
	deliverSignalToGroup(pgid: number, sig: number): boolean {
		let ids = Object.keys(this.tasks).map((k) => parseInt(k, 10));
		let hit = false;
		for (let i = 0; i < ids.length; i++) {
			let t = this.tasks[ids[i]];
			if (t && t.pgid === pgid && t.state !== TaskState.Zombie) {
				this.deliverOne(t, sig);
				hit = true;
			}
		}
		return hit;
	}

	/**
	 * kill(2) semantics: pid > 0 targets one process, pid == 0 the
	 * caller's process group, pid < 0 the group -pid.
	 */
	deliverSignal(from: ITask, pid: number, sig: number, cb: (err: number) => void): void {
		let targets: Task[] = [];
		if (pid > 0) {
			if (pid in this.tasks)
				targets.push(this.tasks[pid]);
		} else {
			let pgid = (pid === 0) ? (<Task>from).pgid : -pid;
			let ids = Object.keys(this.tasks).map((k) => parseInt(k, 10));
			for (let i = 0; i < ids.length; i++) {
				let t = this.tasks[ids[i]];
				if (t && t.pgid === pgid)
					targets.push(t);
			}
		}

		if (!targets.length) {
			cb(-constants.ESRCH);
			return;
		}

		for (let i = 0; i < targets.length; i++)
			this.deliverOne(targets[i], sig);
		cb(0);
	}

	private deliverOne(task: Task, sig: number): void {
		if (task.state === TaskState.Zombie)
			return;

		if (sig === 9 /* SIGKILL */) {
			this.exit(task, -9);
			return;
		}

		// A foreground process may read/write the terminal freely: the
		// tty only stops *background* groups.  Without this check a
		// shell that is in the foreground still gets stopped when its
		// cached pgid disagrees with ours.
		if ((sig === constants.SIGTTIN || sig === constants.SIGTTOU) &&
			task.pgid === this.tty.pgrp &&
			task.state !== TaskState.Stopped)
			return;

		// job control stop
		if (sig === constants.SIGTSTP || sig === constants.SIGSTOP ||
			sig === constants.SIGTTIN || sig === constants.SIGTTOU) {
			this.stopTask(task, sig);
			return;
		}

		// continue
		if (sig === constants.SIGCONT) {
			this.continueTask(task);
			return;
		}

		if (sig === constants.SIGINT) {
			task.pendingSigint = true;
			task.sigintAck = false;
		}
		task.signal('signal' + sig, []);

		// Most programs in this system (browser-node utilities) install
		// no handlers, so a posted signal alone would leave them
		// running.  Give handlers a moment, then make it real.
		if (sig === constants.SIGTERM || sig === constants.SIGHUP ||
			sig === constants.SIGQUIT || sig === constants.SIGINT) {
			let pid = task.pid;
			setTimeout(() => {
				let t = this.tasks[pid];
				if (!t || t.state === TaskState.Zombie || t.state === TaskState.Stopped)
					return;
				if (sig === constants.SIGINT && t.sigintAck)
					return;      // the program handled it (a REPL)
				this.exit(t, -sig);
			}, 300);
		}
	}

	/** Freeze a process: keep the worker, stop scheduling it. */
	stopTask(task: Task, sig: number): void {
		if (task.state === TaskState.Zombie || task.state === TaskState.Stopped)
			return;
		task.stopSignal = sig;
		task.state = TaskState.Stopped;
		task.stopReported = false;
		// a stopped foreground job hands the terminal back to the shell
		let c = this.consoleOfTask(task);
		if (c.fgPid === task.pid) {
			c.fgPid = (c.shellPid && c.shellPid in this.tasks) ? c.shellPid : 0;
			c.tty.fgPid = c.fgPid;
		}
		if (task.parent)
			task.parent.childStopped(task.pid, sig);
	}

	/** Resume a stopped process. */
	continueTask(task: Task): void {
		if (task.state !== TaskState.Stopped)
			return;
		task.stopSignal = 0;
		task.stopReported = false;
		task.state = TaskState.Interruptable;
		task.signal('signal' + constants.SIGCONT, []);
		if (task.parent)
			task.parent.childContinued(task.pid);
	}

	/** tcsetpgrp(3): remember which group owns the terminal. */
	setForegroundPgrp(tty: Tty, pgid: number): void {
		let c = this.consoleOfTty(tty);
		// the tty prefers the exact foreground pid when choosing which
		// blocked reader gets the next line
		let ids = Object.keys(this.tasks).map((k) => parseInt(k, 10));
		for (let i = 0; i < ids.length; i++) {
			let t = this.tasks[ids[i]];
			if (t && t.pgid === pgid && t.state !== TaskState.Zombie && this.consoleOfTask(t) === c) {
				c.fgPid = t.pid;
				c.tty.fgPid = t.pid;
				return;
			}
		}
		c.fgPid = (c.shellPid && c.shellPid in this.tasks) ? c.shellPid : 0;
		c.tty.fgPid = c.fgPid;
	}

	/** Signal the terminal's foreground process group. */
	signalForegroundGroup(sig: number): boolean {
		let pgid = this.tty.pgrp;
		if (!pgid)
			return false;
		if (!this.deliverSignalToGroup(pgid, sig))
			return false;
		return true;
	}

	// ---- process groups ---------------------------------------

	/** setpgid(2): pid 0 means "me", pgid 0 means "my pid". */
	setpgid(task: ITask, pid: number, pgid: number, cb: (err: number) => void): void {
		let target: Task;
		if (pid === 0 || pid === task.pid) {
			target = <Task>task;
		} else {
			// a parent may only move its own children
			if (pid in this.tasks) {
				let t = this.tasks[pid];
				if (t.parent !== task) {
					cb(-constants.EPERM);
					return;
				}
				target = t;
			} else {
				cb(-constants.ESRCH);
				return;
			}
		}

		let want = (pgid === 0) ? target.pid : pgid;
		if (flag('__TTY_DEBUG', false))
			console.log('[k] setpgid request pid=' + pid + ' pgid=' + pgid + ' -> want=' + want);
		// the group has to exist: either it is the target's own pid or
		// some process already leads it
		if (want !== target.pid && !(want in this.tasks)) {
			if (flag('__TTY_DEBUG', false))
				console.log('[k] setpgid rejected: group ' + want + ' has no leader');
			cb(-constants.EPERM);
			return;
		}
		target.pgid = want;
		if (flag('__TTY_DEBUG', false))
			console.log('[k] setpgid pid=' + target.pid + ' -> pgid ' + want + ' (task ' + task.pid + ')');
		cb(0);
	}

	getpgid(task: ITask, pid: number, cb: (err: number, pgid: number) => void): void {
		if (pid === 0)
			return cb(0, (<Task>task).pgid);
		if (!(pid in this.tasks))
			return cb(-constants.ESRCH, 0);
		cb(0, this.tasks[pid].pgid);
	}

	getpgrp(task: ITask): number {
		return (<Task>task).pgid;
	}

	// ---- /proc/ps and /proc/kill -------------------------------

	/** "pid ppid state args" lines, one per process. */
	processListing(): string {
		let out: string[] = [];
		let pids = Object.keys(this.tasks).map((k) => parseInt(k, 10));
		pids.sort((a, b) => a - b);
		for (let i = 0; i < pids.length; i++) {
			let t = this.tasks[pids[i]];
			if (!t)
				continue;
			let parent = t.parent ? t.parent.pid : 0;
			out.push(t.pid + ' ' + parent + ' ' + t.pgid + ' ' + taskStateName(t.state) + ' ' + taskCommandLine(t));
		}
		if (!out.length)
			console.warn('[k] processListing produced no rows (tasks=' + pids.length + ')');
		return out.join('\n') + (out.length ? '\n' : '');
	}

	/** Used by /proc/kill: "<pid> <signal>" (signal may be a number). */
	killByText(text: string): boolean {
		let parts = text.split(/\s+/);
		if (parts.length < 2)
			return false;
		let pid = parseInt(parts[0], 10);
		let sig = parseSignal(parts[1]);
		if (isNaN(pid) || !sig || !(pid in this.tasks))
			return false;
		let task = this.tasks[pid];
		if (sig === constants.SIGKILL || sig === 9) {
			this.exit(task, -9);
			return true;
		}
		this.signal(pid, sig, () => {});
		return true;
	}

	/** Is a shell (not some other program) waiting on the terminal? */
	private shellIsReading(c: Console): boolean {
		return this.innermostShell(c) !== null;
	}

	/**
	 * The shell that `exit` should act on: with nested shells, the
	 * newest one.  This is the one the user is looking at.
	 */
	private innermostShell(c: Console): Task | null {
		let ids = Object.keys(this.tasks).map((k) => parseInt(k, 10)).sort((a, b) => b - a);
		let candidate: Task = null;
		for (let i = 0; i < ids.length; i++) {
			let t = this.tasks[ids[i]];
			if (!t || t.state === TaskState.Zombie)
				continue;
			if (!/(^|\/)sh$/.test(t.exePath || ''))
				continue;
			if (!candidate)
				candidate = t;
			// prefer the one that is actually blocked on this console
			if (c.tty.hasPendingRead() && t.pid === c.tty.foregroundReaderPid())
				return t;
		}
		return candidate;
	}

	/** `exit N`: if dash does not manage to exit, make it exit. */
	private armExitFallback(code: number): void {
		let pid = this.ttyFgPid || this.ttyShellPid;
		setTimeout(() => {
			let t = this.tasks[pid];
			if (t && t.state !== TaskState.Zombie)
				this.exit(t, code);
		}, 500);
	}

	// ---- readline-ish services ---------------------------------

	private historyKey: string = 'browsix.history';

	private loadHistory(): string[] {
		try {
			if (typeof localStorage === 'undefined')
				return [];
			let raw = localStorage.getItem(this.historyKey);
			if (!raw)
				return [];
			let h = JSON.parse(raw);
			return Array.isArray(h) ? h.slice(-200) : [];
		} catch (e) {
			return [];
		}
	}

	private rememberCommand(consoleId: number, line: string): void {
		if (!line.trim())
			return;
		let ed = this.consoles[consoleId].editor;
		let h = ed.history;
		if (h.length && h[h.length - 1] === line)
			return;
		ed.pushHistory(line);
		try {
			if (typeof localStorage !== 'undefined')
				localStorage.setItem(this.historyKey, JSON.stringify(h));
		} catch (e) { /* private mode, quota, ... */ }
	}

	/** Program names we can complete without touching the disk. */
	private builtins: string[] = ['cd', 'pwd', 'exit', 'read', 'export', 'unset',
		'trap', 'set', 'shift', 'eval', 'exec', 'source', '.', 'test', '['];

	completeWord(prefix: string): Promise<string[]> {
		return new Promise<string[]>((resolve) => {
			let slash = prefix.lastIndexOf('/');
			if (slash >= 0) {
				let dir = prefix.slice(0, slash) || '/';
				let base = prefix.slice(slash + 1);
				this.kernelReaddir(dir, (names: string[]) => {
					let out = names
						.filter((n) => n.indexOf(base) === 0 && n.charAt(0) !== '.')
						.map((n) => prefix.slice(0, slash + 1) + n + (this.isDir(dir, n) ? '/' : ''));
					resolve(out.sort());
				});
				return;
			}
			// command position or a plain word: commands + files
			this.commandNames((cmds: string[]) => {
				this.kernelReaddir('.', (files: string[]) => {
					let out: string[] = [];
					for (let i = 0; i < cmds.length; i++)
						if (cmds[i].indexOf(prefix) === 0) out.push(cmds[i] + ' ');
					for (let i = 0; i < files.length; i++) {
						let n = files[i];
						if (n.charAt(0) === '.' && prefix.charAt(0) !== '.') continue;
						if (n.indexOf(prefix) === 0) out.push(n + (this.isDir('.', n) ? '/' : ''));
					}
					resolve(out);
				});
			});
		});
	}

	private dirCache: {[path: string]: string[]} = {};

	private kernelReaddir(path: string, cb: (names: string[]) => void): void {
		if (this.dirCache[path])
			return cb(this.dirCache[path]);
		this.fs.readdir(path, (err: any, names: string[]) => {
			if (err || !names) {
				cb([]);
				return;
			}
			this.dirCache[path] = names;
			cb(names);
		});
	}

	private isDir(dir: string, name: string): boolean {
		let p = dir === '/' ? '/' + name : dir + '/' + name;
		let cache = this.dirCache['stat:' + p];
		if (cache === undefined) {
			// we cannot block here; assume not-a-dir on first sight
			return false;
		}
		return cache === '1';
	}

	private commandNames(cb: (cmds: string[]) => void): void {
		if (this.commandCache)
			return cb(this.commandCache);
		this.kernelReaddir('/usr/bin', (names: string[]) => {
			this.commandCache = names.concat(this.builtins);
			cb(this.commandCache);
		});
	}

	/**
	 * Deliver a signal to whichever process currently owns the
	 * terminal, falling back to the shell.  '^C' goes through here.
	 */
	signalForeground(tty: Tty, sig: number): void {
		const c = this.consoleOfTty(tty);
		const ttyFgPid = c.fgPid;
		const ttyShellPid = c.shellPid;
		// The terminal knows which group owns it (tcsetpgrp).  Use
		// that when it points at a real, non-shell group: that is
		// what makes ^C/^Z behave like a real tty.
		let fgPgid = tty.pgrp;
		let shell = (ttyShellPid in this.tasks) ? this.tasks[ttyShellPid] : null;
		if (fgPgid && shell && fgPgid !== shell.pgid) {
			if (sig === 2 || sig === 3) {
				tty.interruptReader();
				this.deliverSignalToGroup(fgPgid, sig);
				this.armGroupInterruptFallback(fgPgid, sig);
				return;
			}
			if (this.deliverSignalToGroup(fgPgid, sig)) {
				if (sig === 20) {
					c.fgPid = ttyShellPid;
					tty.fgPid = ttyShellPid;
				}
				return;
			}
		}

		let target = ttyFgPid;
		if (!target || !(target in this.tasks))
			target = ttyShellPid;
		if (!target || !(target in this.tasks))
			return;

		// A signal aimed at the shell while it waits for input must
		// not kill it: an interactive shell ignores SIGINT and just
		// abandons the current line, then prints a fresh prompt.
		if (target === ttyShellPid) {
			if (sig === 2 /* SIGINT */ || sig === 3 /* SIGQUIT */) {
				// Two steps, because both behaviours are wanted:
				//   1. EINTR, so `read` returns and a
				//      `trap ... INT` handler gets to run
				//   2. a blank line, because dash's read builtin
				//      transparently retries on EINTR and would
				//      otherwise leave the user without a prompt
				let interrupted = tty.interruptReader();
				if (!interrupted) {
					tty.submitEmptyLine();
				} else {
					setTimeout(() => {
						if (!tty.hasPendingRead())
							tty.submitEmptyLine();
					}, 0);
				}
			}
			return;
		}

		// a blocked read returns EINTR, so `read`-style programs stop
		// waiting even if they install no handler
		if (sig === 2 /* SIGINT */ || sig === 3 /* SIGQUIT */)
			tty.interruptReader();

		// ask the process to handle the signal ...
		this.signal(target, sig, () => {});

		// ... but most browser-node programs do not install signal
		// handlers, and an emterpreted process may be parked in a
		// blocking syscall that will never resume.  Make sure ^C
		// actually stops the foreground job.
		this.armInterruptFallback(task, sig);
	}

	/**
	 * Run a command with fd 0/1/2 wired to the terminal.  This is
	 * the interactive counterpart of system(); the callbacks are
	 * optional (the tty is the output sink).
	 */
	systemTty(cmd: string, onExit?: ExitCallback, onStdout?: OutputCallback, onStderr?: OutputCallback): void {
		this.systemTtyOn(0, cmd, onExit, onStdout, onStderr);
	}

	/**
	 * Start a command with fd 0/1/2 wired to one console's terminal.
	 * Used for the login shell (console 0 at boot, and every tab the
	 * user opens afterwards).
	 */
	systemTtyOn(consoleId: number, cmd: string, onExit?: ExitCallback, onStdout?: OutputCallback, onStderr?: OutputCallback): void {
		let c = this.consoles[consoleId];
		if (!c)
			return;
		let parts: string[] = parseCommand(cmd);
		let env: string[] = defaultEnvironment();
		// the descriptors resolve their pgid lazily: the task object
		// only exists after spawn() returns
		let spawned: Task = null;
		let pgid = (): number => (spawned ? spawned.pgid : 0);
		let taskPid = (): number => (spawned ? spawned.pid : 0);
		let files: {[n: number]: IFile; } = {
			0: new TtyFile(c.tty, -1, pgid, taskPid),
			1: new TtyFile(c.tty, -1, pgid, taskPid),
			2: new TtyFile(c.tty, -1, pgid, taskPid),
		};
		c.tty.setEditor(c.editor);
		c.editor.reset();
		this.spawn(null, '/', parts[0], parts, env, null, (err: any, pid: number) => {
			if (err) {
				let code = -666;
				if (err.errno === ENOENT) {
					code = -constants.ENOENT;
					c.tty.writeString(parts[0] + ': command not found\n');
				}
				if (onExit) onExit(-1, code);
				return;
			}
			let t = this.tasks[pid];
			spawned = t;
			t.console = c.id;
			c.shellPid = pid;
			c.fgPid = pid;
			// the login shell starts in the bootstrap group, in the
			// foreground: this is what setjobctl() checks for
			t.pgid = BOOTSTRAP_PGRP;
			c.tty.pgrp = t.pgid;
			c.tty.fgPid = pid;
			this.onWedged = (wpid: number) => {
				if (wpid !== pid) return;
				// give the UI a chance to restart the session
			};
			if (onExit) t.onExit = onExit;
			if (onStdout && isPipe(t.files[1]))
				(<PipeFile>t.files[1]).addEventListener('write', onStdout);
			if (onStderr && isPipe(t.files[2]))
				(<PipeFile>t.files[2]).addEventListener('write', onStderr);
		}, files);
	}

	system(cmd: string, onExit: ExitCallback, onStdout: OutputCallback, onStderr: OutputCallback): void {
		let parts: string[] = parseCommand(cmd);
		let env: string[] = defaultEnvironment();
		this.tty.setEditor(this.editor);
		this.editor.reset();
		this.spawn(null, '/', parts[0], parts, env, null, (err: any, pid: number) => {
			if (err) {
				let code = -666;
				if (err.errno === ENOENT) {
					code = -constants.ENOENT;
					onStderr(-1, parts[0] + ": command not found\n");
				}
				onExit(-1, code);
				return;
			}
			let t = this.tasks[pid];
			t.onExit = onExit;

			let stdout = <PipeFile>t.files[1];
			let stderr = <PipeFile>t.files[2];

			stdout.addEventListener('write', onStdout);
			stderr.addEventListener('write', onStderr);
		});
	}

	httpRequest(url: string, cb: any): void {
		let port = 80;
		let parts = url.split('://')[1].split('/');
		let host = parts[0];
		let path = '/' + parts.slice(1).join('/');
		if (host.indexOf(':') > -1) {
			let sPort = '';
			[host, sPort] = host.split(':');
			port = parseInt(sPort, 10);
		}

		let req = 'GET ' + url + ' HTTP/1.1\r\n';
		req += 'Host: localhost:' + port + '\r\n';
		req += 'User-Agent: Browsix/1.0\r\n';
		req += 'Accept: */*\r\n\r\n';

		let resp: any[] = [];
		let f = new SocketFile(null);

		let p = new HTTPParser(HTTPParser.RESPONSE);

		let getHeader = (name: string): string => {
			let lname = name.toLowerCase();
			for (let i = 0; i+1 < p.info.headers.length; i += 2) {
				if (p.info.headers[i].toLowerCase() === lname)
					return p.info.headers[i+1];
			}
			return '';
		};

		p.isUserCall = true;
		p[HTTPParser.kOnHeadersComplete] = (info: any) => {
			// who cares
		};

		p[HTTPParser.kOnBody] = (chunk: any, off: number, len: number) => {
			resp.push(chunk.slice(off, off+len));
		};
		p[HTTPParser.kOnMessageComplete] = () => {
			f.unref();

			let mime = getHeader('Content-Type');
			if (!mime) {
				console.log('WARN: no content-type header');
				mime = 'text/plain';
			}
			let response = Buffer.concat(resp);
			let data = new Uint8Array(response.data.buff.buffer, 0, response.length);

			// FIXME: only convert to blob if
			// xhr.responseType === 'blob'
			let blob = new Blob([data], {type: mime});

			let ctx: any = {
				status: p.info.statusCode,
				response: blob,
			};

			cb.apply(ctx, []);
		};

		let buf = new Buffer(64*1024);
		function onRead(err: any, len?: number): void {
			if (err) {
				// TODO: proper logging
				console.log('http read error: ' + err);
				return;
			}
			p.execute(buf.slice(0, len));
			if (len > 0) {
				buf = new Buffer(64*1024);
				f.read(buf, -1, onRead);
			}
		}

		this.connect(f, host, port, (err: any) => {
			if (err) {
				console.log('connect failed: ' + err);
				return;
			}
			//console.log('connected to ' + port);
			f.read(buf, -1, onRead);

			f.write(new Buffer(req, 'utf8'), -1, (ierr: any, len?: number) => {
				if (ierr)
					console.log('err: ' + ierr);
			});
			//(<any>window).F = f;
		});
	}

	wait(pid: number): void {
		if ((pid in this.tasks) && this.tasks[pid].state === TaskState.Zombie)
			delete this.tasks[pid];
		else
			console.log('wait called for bad pid ' + pid);
	}

	exit(task: Task, code: number): void {
		if (flag('__TTY_DEBUG', false))
			console.log('[k] exit pid=' + task.pid + ' code=' + code);
		// it is possible to get multiple 'exit' messages from
		// a node app.  As the kernel should be robust to
		// errors in applications, handle that here (in
		// addition to fixing in apps)
		if (task.state === TaskState.Zombie) {
			console.log('warning, got more than 1 exit call from ' + task.pid);
			return;
		}
		task.exit(code);
		this.klog.line('exit pid ' + task.pid + ' code ' + code);
		// if the foreground process is gone, the shell of that console
		// gets the terminal back
		let c = this.consoleOfTask(task);
		if (c.fgPid === task.pid) {
			c.fgPid = (c.shellPid && c.shellPid in this.tasks) ? c.shellPid : 0;
			c.tty.fgPid = c.fgPid;
		}
		// a program that died while the terminal was raw must not drag
		// that state back to the shell (but leave `stty raw` alone: that
		// did not come through this trap)
		if (task.ttyRawMode && !c.tty.icanon)
			c.tty.abandonRaw();
	}

	// implement kill on the Kernel because we need to adjust our
	// list of all tasks.
	kill(pid: number): void {
		if (!(pid in this.tasks))
			return;
		let task = this.tasks[pid];
		// TODO: this should deliver a signal and then wait a
		// short amount of time before killing the worker
		this.exit(task, -666);
	}

	signal(pid: number, sig: number, cb: (err: number) => void): void {
		// TODO: support 'broadcast' signals
		if (pid === -1)
			return cb(-constants.EPERM);

		if (!(pid in this.tasks))
			return cb(-constants.ESRCH);

		this.tasks[pid].signal('signal' + sig, []);
		cb(0);
	}


	unbind(s: IFile, addr: string, port: number): any {
		if (!(port in this.ports))
			return;
		if (s !== this.ports[port]) {
			console.log('unbind for wrong port?');
			return;
		}
		delete this.ports[port];
	}

	bind(s: SocketFile, addr: string, port: number, cb: (err: number) => void): any {
		if (port in this.ports)
			return 'port ' + port + ' already bound';
		this.ports[port] = s;
		s.port = port;
		s.addr = addr;
		cb(0);
	}

	connect(f: IFile, addr: string, port: number, cb: ConnectCallback): void {
		if (addr === '0.0.0.0')
			addr = '127.0.0.1';
		if (addr !== 'localhost' && addr !== '127.0.0.1') {
			console.log('TODO connect(): only localhost supported for now');
			cb(-constants.ECONNREFUSED);
			return;
		}

		if (!(port in this.ports)) {
			cb(-constants.ECONNREFUSED);
			return;
		}

		let listener = this.ports[port];
		if (!listener.isListening) {
			cb(-constants.ECONNREFUSED);
			return;
		}

		let local = <SocketFile>(<any>f);
		listener.doAccept(local, addr, port, cb);
	}

	doSyscall(syscall: Syscall): void {
		// A bug in one syscall handler must not take the whole
		// kernel (and therefore every process) down with it.
		try {
			this.dispatchSyscall(syscall);
		} catch (e) {
			console.error('[kernel] syscall ' + syscall.name + ' threw:', e);
			try {
				// tell the caller something went wrong instead of
				// leaving it blocked forever
				syscall.ctx.complete(-constants.EIO);
			} catch (e2) {
				console.error('[kernel] could not reply to failed syscall:', e2);
			}
		}
	}

	private dispatchSyscall(syscall: Syscall): void {
		const self: Kernel = this;
		// anything that can change the writable layer makes the snapshot
		// stale; the flush itself is debounced
		switch (syscall.name) {
		case 'pwrite': case 'write': case 'mkdir': case 'unlink':
		case 'rmdir': case 'rename': case 'utimes': case 'futimes':
			this.markPersistDirty();
			// the filesystem operation is asynchronous, so snapshot after
			// the syscall replies rather than before it runs
			try {
				const ctx: any = syscall.ctx;
				const orig = ctx.complete.bind(ctx);
				ctx.complete = function(): void {
					orig.apply(null, arguments);
					self.scheduleMirror();
				};
			} catch (e) { /* not fatal */ }
			break;
		}
		if (syscall.name in this.syscalls) {
			if (STRACE) {
				let argfmt = (arg: any): string => {
					if (arg.constructor === Uint8Array) {
						let len = arg.length;
						if (len > 0 && arg[len - 1] === 0)
							len--;
						return '(' + len + ') ' + utf8Slice(arg, 0, len > 32 ? 32 : len);
					} else if (typeof arg === 'string' && arg.length > 32) {
						return arg.slice(0, 32);
					} else {
						return '' + arg;
					}
				};

				if (syscall.args === undefined)
					syscall.args = [undefined];
				let arg = argfmt(syscall.args[0]);
				if (syscall.args[1]) {
					arg += '\t' + argfmt(syscall.args[1]);
				}
				console.log('[' + syscall.ctx.task.pid + '|' + syscall.ctx.id + '] \tsys_' + syscall.name + '\t' + arg);
			}
			this.syscalls[syscall.name].apply(this.syscalls, syscall.callArgs());
		} else {
			console.log('unknown syscall ' + syscall.name);
		}
	}

	spawn(
		parent: Task, cwd: string, name: string, args: string[],
		envArray: string[], filesArray: number[],
		cb: (err: number, pid: number)=>void,
		initialFiles?: {[n: number]: IFile; }): void {

		let pid = this.nextTaskId();

		envArray = envArray || [];
		let env: Environment = {};
		for (let i = 0; i < envArray.length; i++) {
			let s = envArray[i];
			let eq = s.search('=');
			if (eq < 0)
				continue;
			let k = s.substring(0, eq);
			let v = s.substring(eq+1);
			env[k] = v;
		}

		// sparse map of files
		let files: {[n: number]: IFile; } = [];
		// if a task is a child of another task and has been
		// created by a call to spawn(2), inherit the parent's
		// file descriptors.
		if (filesArray && parent) {
			for (let i = 0; i < filesArray.length; i++) {
				let fd = filesArray[i];
				if (!(fd in parent.files)) {
					console.log('spawn: tried to use bad fd ' + fd);
					break;
				}
				files[i] = parent.files[fd];
				files[i].ref();
			}
		} else if (initialFiles) {
			// caller supplied fd 0/1/2 (used for terminal spawns)
			for (let k in initialFiles) {
				if (!initialFiles.hasOwnProperty(k))
					continue;
				files[+k] = initialFiles[+k];
				files[+k].ref();
			}
		} else {
			files[0] = new NullFile();
			files[1] = new PipeFile();
			files[2] = new PipeFile();
		}

		let task = new Task(this, parent, pid, '/', name, args, env, files, null, null, null, cb);
		this.tasks[pid] = task;
		this.klog.line('exec ' + name + (args && args.length > 1 ? ' ' + args.slice(1).join(' ') : '') +
			' pid ' + pid + (parent ? ' ppid ' + parent.pid : ''));

		// a process that gets the terminal becomes the foreground
		// process unless job control moved it to a background group
		if (files[0] && isTtyFile(files[0])) {
			let c = this.consoleOfTty((<TtyFile>files[0]).tty);
			task.console = c.id;
			c.fgPid = pid;
			// only steal the terminal if the group already owns it:
			// background jobs must not
			if (task.pgid === c.tty.pgrp)
				c.tty.fgPid = pid;

			// The console starts /bin/login, which then spawns the real
			// shell; from then on the *shell* is the terminal's shell, not
			// login.  Without this, ^C at a job is routed against login's
			// group and can take the shell down.
			if (parent && parent.pid === c.shellPid) {
				c.shellPid = pid;
				this.ttyFgPid = pid;
				this.tty.fgPid = pid;
				this.tty.pgrp = task.pgid;
			}
		}
	}

	fork(parent: Task, heap: ArrayBuffer, forkArgs: any, cb: (pid: number) => void): void {
		let pid = this.nextTaskId();
		let cwd = parent.cwd;
		let filename = parent.exePath;
		let args = parent.args;
		let env = parent.env;

		let files: {[n: number]: IFile; } = _clone(parent.files);

		// The child must have its *own* terminal descriptors: a
		// TtyFile remembers which process group it belongs to, and a
		// forked child is usually moved into a new group.  Sharing the
		// parent's descriptors made a nested shell's reads look like
		// the parent's, so the tty kept handing it the parent's lines.
		let forkedTaskRef: Task = null;
		for (let i in files) {
			if (!files.hasOwnProperty(i))
				continue;
			if (!files[i])
				continue;
			if (files[i] instanceof TtyFile) {
				files[i] = new TtyFile(this.tty, -1,
					() => forkedTaskRef ? forkedTaskRef.pgid : 0,
					() => forkedTaskRef ? forkedTaskRef.pid : 0);
			} else {
				files[i].ref();
			}
		}

		let blobUrl = parent.blobUrl;

		// don't need to open() filename(?) - skip to  fileOpened
		let forkedTask = new Task(
			this, parent, pid, cwd, filename, args, env,
			files, blobUrl, heap, forkArgs, (err: any, pid: number) => {
				if (err) {
					console.log('fork failed in kernel: ' + err);
					cb(-1);
				}
				cb(pid);
			});
		this.tasks[pid] = forkedTask;
		forkedTaskRef = forkedTask;
		// at fork time the child still holds the parent's image (dash copies
		// itself and execs afterwards), so there is no command name to log
		this.klog.line('fork pid ' + pid + ' ppid ' + parent.pid);
	}

	private nextTaskId(): number {
		let id = ++this.taskIdSeq;
		this.lastPid = id;
		return id;
	}

}

export enum TaskState {
	Starting,
	Running,
	Interruptable,
	Zombie,
	// a job control stop (SIGTSTP/SIGSTOP): the worker is alive but
	// the process is not scheduled and its parent is told about it
	Stopped,
}

// https://stackoverflow.com/questions/728360/most-elegant-way-to-clone-a-javascript-object
function _clone(obj: any): any {
	if (null === obj || 'object' !== typeof obj)
		return obj;
	let copy: any = obj.constructor();
	for (let attr in obj) {
		if (obj.hasOwnProperty(attr))
			copy[attr] = obj[attr];
	}
	return copy;
}

export class Task implements ITask {
	kernel: IKernel;
	worker: Worker;

	state: TaskState;

	pid: number;

	// which virtual console this process is attached to (inherited)
	console: number = 0;

	// sparse map of files
	files: {[n: number]: IFile; } = {};

	exitCode: number;

	exePath: string;
	exeFd: any;
	blobUrl: string;
	args: string[];
	env: Environment;
	pendingExePath: string;
	pendingArgs: string[];
	pendingEnv: Environment;
	cwd: string; // must be absolute path

	// see ITask.ttyRawMode
	ttyRawMode: boolean = false;

	// see ITask.pendingSigint / sigintAck
	pendingSigint: boolean = false;
	sigintAck: boolean = false;

	waitQueue: any[] = [];

	heapu8: Uint8Array;
	heap32: Int32Array;
	sheap: SharedArrayBuffer;
	waitOff: number;

	// used during fork, unset after that.
	heap: ArrayBuffer;
	forkArgs: any;

	parent: Task;
	children: Task[] = [];

	onExit: ExitCallback;

	priority: number;

	// identity, learned from the environment at exec time (there is no
	// auth layer below this; su/passwd maintain /etc/shadow)
	uid: number = 1000;
	gid: number = 1000;

	// creation mask, per process: new files get mode & ~umask
	umask: number = 0o022;

	// POSIX process group.  Inherited from the parent; setpgid(2) can
	// move a process (or a child, before it execs) into another group.
	pgid: number;

	// signal that stopped the process (valid when state is Stopped)
	stopSignal: number = 0;

	// a stopped child is reported to wait(2) exactly once; without
	// this, a parent that drains with WNOHANG spins forever
	stopReported: boolean = false;

	private msgIdSeq: number = 1;
	private onRunnable: (err: number, pid: number) => void;

	private syncSyscall: (n: number, args: number[]) => void;
	private syncSyscallStart: number = 0.0;

	private timeWorkerStart: number = 0.0;
	private timeFirstMsg: number = 0.0;
	private timeSyscallTotal: number = 0.0;

	constructor(
		kernel: Kernel, parent: Task, pid: number, cwd: string,
		filename: string, args: string[], env: Environment,
		files: {[n: number]: IFile; }, blobUrl: string,
		heap: ArrayBuffer, forkArgs: any,
		cb: (err: number, pid: number) => void) {

		//console.log('spawn PID ' + pid + ': ' + args.join(' '));

		this.state = TaskState.Starting;
		this.pid = pid;
		this.parent = parent;
		this.kernel = kernel;
		this.exeFd = null;
		this.cwd = cwd;
		this.priority = 0;
		if (parent) {
			this.priority = parent.priority;
			this.parent.children.push(this);
		}

		this.files = files;

		// a new process joins its parent's group (POSIX); a process
		// with no parent becomes the leader of its own group
		this.pgid = parent ? parent.pgid : pid;
		// ... and its parent's console, unless spawn() says otherwise
		this.console = parent ? parent.console : 0;

		this.blobUrl = blobUrl;
		this.heap = heap;
		this.forkArgs = forkArgs;

		// often, something needs to be done after this task
		// is ready to go.  Keep track of that callback here
		// -- this is overriden in exec().
		this.onRunnable = cb;

		// the JavaScript code of the worker that we're
		// launching comes from the filesystem - unless we are
		// forking and have a blob URL, we need to read-in that
		// file (potentially from an XMLHttpRequest) and
		// continue initialization when it is ready.

		if (blobUrl) {
			this.pendingExePath = filename;
			this.pendingArgs = args;
			this.pendingEnv = env;
			this.blobReady(blobUrl);
		} else {
			this.exec(filename, args, env, cb);
		}
	}

	personality(kind: number, sab: SharedArrayBuffer, off: number, cb: (err: number) => void): void {
		if (kind !== PER_BLOCKING) {
			cb(-EINVAL);
			return;
		}
		this.timeFirstMsg = performance.now();

		this.sheap = sab;
		this.heapu8 = new Uint8Array(sab);
		this.heap32 = new Int32Array(sab);
		this.waitOff = off;
		this.syncSyscall = syncSyscalls((<Kernel>this.kernel).syscallsCommon, this, (ret: number) => {
			this.timeSyscallTotal += performance.now() - this.syncSyscallStart;

			Atomics.store(this.heap32, (this.waitOff >> 2)+1, ret);
			Atomics.store(this.heap32, this.waitOff >> 2, 1);
			Atomics.wake(this.heap32, this.waitOff >> 2, 1);
			// console.log('[' + this.pid + '] \t\tDONE \t' + ret);
		});

		cb(null);
	}

	exec(filename: string, args: string[], env: Environment, cb: (err: any, pid: number) => void): void {
		// follow symlinks to the real program, then require an execute
		// bit.  This is the one check that even root cannot skip.
		let r = this.kernel.fsmeta.resolvePath(this.cwd, filename, true);
		if (r.err) {
			cb({ errno: -r.err }, undefined);
			return;
		}
		filename = r.path;
		if (this.kernel.fsmeta.deniedTraverse(filename, this.uid, this.gid, 1)) {
			cb({ errno: -constants.EACCES }, undefined);
			return;
		}
		// stat first: a missing file must report ENOENT, not "no execute
		// bit" -- the PATH search in spawn(2) only advances on ENOENT
		this.kernel.fs.stat(filename, (serr: any) => {
			if (serr) {
				cb({ errno: -constants.ENOENT }, undefined);
				return;
			}
			const o = this.kernel.fsmeta.owner(filename);
			const perm = this.kernel.fsmeta.modeOf(filename, false);
			if (!accessAllowed(perm, o.uid, o.gid, this.uid, this.gid, 1)) {
				cb({ errno: -constants.EACCES }, undefined);
				return;
			}
			this.startExec(filename, args, env, cb);
		});
	}

	private startExec(filename: string, args: string[], env: Environment,
	                  cb: (err: any, pid: number) => void): void {
		this.pendingExePath = filename;
		this.pendingArgs = args;
		this.pendingEnv = env;

		// console.log('EXEC: ' + filename + ' -- [' + (args.join(',')) + ']');

		// often, something needs to be done after this task
		// is ready to go.  Keep track of that callback here.
		this.onRunnable = cb;

		setImmediate(() => {
			this.kernel.fs.open(filename, 'r', this.fileOpened.bind(this));
		});
	}

	chdir(path: string, cb: Function): void {
		if (!path.length) {
			cb(-constants.ENOENT);
			return;
		}
		// expand symlinks and check traversal before anything else: a
		// process cannot discover what is inside a directory it may not
		// search
		let r = this.kernel.fsmeta.resolvePath(this.cwd, path, true);
		if (r.err) {
			cb(r.err);
			return;
		}
		path = r.path;
		if (this.kernel.fsmeta.deniedTraverse(path, this.uid, this.gid, 1)) {
			cb(-constants.EACCES);
			return;
		}
		// kernel-owned directories (/dev, /proc, /proc/<pid>) do not exist
		// on disk, so stat() would say ENOENT; they are real directories
		// as far as a process is concerned
		if (isSyntheticDir(path) || path === '/proc') {
			this.cwd = path;
			cb(0);
			return;
		}
		let pn = procLookup(this.kernel.procEnv(), path, this);
		if (pn) {
			if (pn.names) {
				this.cwd = path;
				cb(0);
			} else {
				cb(-constants.ENOTDIR);
			}
			return;
		}
		// make sure we are chdir'ing into a (1) directory that (2)
		// exists and (3) we may search
		this.kernel.fs.stat(path, (err: any, stats: any) => {
			if (err) {
				cb(-EACCES);
				return;
			}
			if (!stats.isDirectory()) {
				cb(-constants.ENOTDIR);
				return;
			}
			const o = this.kernel.fsmeta.owner(path);
			const mode = this.kernel.fsmeta.modeOf(path, true);
			if (!accessAllowed(mode, o.uid, o.gid, this.uid, this.gid, 1)) {
				cb(-constants.EACCES);
				return;
			}
			this.cwd = path;
			cb(0);
		});
	}

	allocFD(): number {
		let n = 0;
		for (n = 0; this.files[n]; n++) {}

		return n;
	}

	addFile(f: IFile): number {
		let n = this.allocFD();
		this.files[n] = f;
		return n;
	}

	fileOpened(err: any, fd: any): void {
		if (err) {
			this.onRunnable(err, undefined);
			let code = -1;
			if (err.errno)
				code = -err.errno;
			this.exit(code);
			return;
		}
		this.exeFd = fd;
		this.kernel.fs.fstat(fd, (serr: any, stats: any) => {
			if (serr) {
				this.onRunnable(serr, undefined);
				let code = -1;
				if (serr.errno)
					code = -serr.errno;
				this.exit(code);
				return;
			}
			let buf = new Buffer(stats.size);
			this.kernel.fs.read(fd, buf, 0, stats.size, 0, this.fileRead.bind(this, fd));
		});
	}

	fileRead(fd: number, err: any, bytesRead: number, buf: Buffer): void {
		// we don't care about errors, just releasing resources
		this.kernel.fs.close(fd, function(e?: any): void {});

		if (err) {
			this.onRunnable(err, undefined);
			this.exit(-1);
			return;
		}

		function isShebang(buf: Buffer): boolean {
			return buf.length > 2
				&& buf.readUInt8(0) === 0x23 /*'#'*/
				&& buf.readUInt8(1) === 0x21 /*'!'*/;
		}

		function isWasm(buf: Buffer): boolean {
			return buf.length > 4
				&& buf.readUInt8(0) === 0x00 /*null*/
				&& buf.readUInt8(1) === 0x61 /*'a'*/
				&& buf.readUInt8(2) === 0x73 /*'s'*/
				&& buf.readUInt8(3) === 0x6d /*'m'*/;
		}

		// Some executables (typically scripts) have a shebang
		// line that specifies an interpreter to use on the
		// rest of the file.  Check for that here, and adjust
		// things accordingly.
		//
		// TODO: abstract this into something like a binfmt
		// handler
		if (isShebang(buf)) {
			let newlinePos = buf.indexOf('\n');
			if (newlinePos < 0)
				throw new Error('shebang with no newline: ' + buf);
			let shebang = buf.slice(2, newlinePos).toString();
			buf = buf.slice(newlinePos+1);

			let parts = shebang.match(/\S+/g);
			let cmd = parts[0];

			// many commands don't want to hardcode the
			// path to the interpreter (for example - on
			// OSX node is located at /usr/local/bin/node
			// and on Linux it is typically at
			// /usr/bin/node).  This type of issue is
			// worked around by using /usr/bin/env $EXE,
			// which consults your $PATH.  We special case
			// that here for 2 reasons - to avoid
			// implementing env (minor), and as a
			// performance improvement (major).
			if (parts.length === 2 && (parts[0] === '/usr/bin/env' || parts[0] === '/bin/env')) {
				cmd = '/usr/bin/' + parts[1];
			}

			// make sure this argument is an
			// absolute-valued path.
			this.pendingArgs[0] = this.pendingExePath;

			this.pendingArgs = [cmd].concat(this.pendingArgs);

			// OK - we've changed what our executable is
			// at this point so we need to read in the new
			// exe.
			this.kernel.fs.open(cmd, 'r', this.fileOpened.bind(this));
			return;
		} else if (isWasm(buf)) {
			this.pendingArgs = ['/usr/bin/ld'].concat(this.pendingArgs);
			this.kernel.fs.open('/usr/bin/ld', 'r', this.fileOpened.bind(this));
			return;
		}

		let jsBytes = new Uint8Array((<any>buf).data.buff.buffer);
		let blob = new Blob([jsBytes], {type: 'text/javascript'});
		jsBytes = undefined;
		let blobUrl = window.URL.createObjectURL(blob);

		// keep a reference to the URL so that we can use it for fork().
		this.blobUrl = blobUrl;

		this.blobReady(blobUrl);
	}

	blobReady(blobUrl: string): void {
		if (this.worker) {
			this.worker.onmessage = undefined;
			this.worker.terminate();
			this.worker = undefined;
		}
		this.timeWorkerStart = performance.now();
		this.worker = new Worker(blobUrl);
		this.worker.onmessage = this.syscallHandler.bind(this);
		this.worker.onerror = (err: ErrorEvent): void => {
			// if we're already a zombie, we have already
			// exited the process (according to the
			// kernel's record keeping) through an explict
			// exit() call.  Ignore this onerror message.
			if (this.state === TaskState.Zombie)
				return;

			// A write to a pipe nobody reads any more fails with
			// EPIPE, which surfaces here as an uncaught exception.
			// That is the moral equivalent of SIGPIPE: die quietly.
			if (err && /-32\b|\(-32\)/.test(err.message || '')) {
				// broken pipe: the historical exit status is
				// 128 + SIGPIPE, which keeps shells quiet about it
				this.kernel.exit(<Task><any>this, 141);
				return;
			}

			// in this case, our onerror handler was
			// called before we received any explicit exit
			// message

			// console.log("onerror arrived before exit() syscall");

			if (this.files[2]) {
				console.log(err);
				// the wasm hosts throw this when the page is not
				// cross-origin isolated; a bare "Error while executing"
				// would hide the actual reason
				let text = err && err.message && /SharedArrayBuffer/.test(err.message)
					? this.pendingExePath + ': needs SharedArrayBuffer (the page must be ' +
					  'cross-origin isolated: COOP/COEP). JavaScript tools still work.\n'
					: 'Error while executing ' + this.pendingExePath + ': ' + err.message + '\n';
				// build the buffer by hand: the bundled Buffer's
				// (string, encoding) constructor is a stub here
				let msg = new Buffer(text.length);
				for (let i = 0; i < text.length; i++)
					msg.writeUInt8(text.charCodeAt(i) & 0xff, i);
				this.files[2].write(msg, -1, () => {
					// setTimeout on purpose
					setTimeout(() => {
						this.kernel.exit(this, -1);
					});
				});
			} else {
				// setTimeout on purpose
				setTimeout(() => {
					this.kernel.exit(this, -1);
				});
			}
		};

		let heap = this.heap;
		let args = this.forkArgs;

		this.heap = undefined;
		this.forkArgs = undefined;

		this.args = this.pendingArgs;
		this.env = this.pendingEnv;
		this.exePath = this.pendingExePath;
		this.applyIdentity();
		this.pendingArgs = undefined;
		this.pendingEnv = undefined;
		this.pendingExePath = undefined;

		this.signal(
			'init',
			[this.args, this.env, this.kernel.debug, this.pid, heap, args],
			heap ? [heap] : null);

		this.onRunnable(null, this.pid);
		this.onRunnable = undefined;
	}

	// returns 0 on success, -1 on failure
	setPriority(prio: number): number {
		// TODO: on UNIX, only root can 'nice down' - AKA
		// increase their priority by being less-nice.  We
		// don't enforce that here - essentially everyone is
		// root.
		this.priority += prio;
		if (this.priority < PRIO_MIN)
			this.priority = PRIO_MIN;
		if (this.priority >= PRIO_MAX)
			this.priority = PRIO_MAX-1;
		return 0;
	}

	wait4(pid: number, options: number, cb: (pid: number, wstatus?: number, rusage?: any) => void): void {
		// POSIX status encoding: WIFEXITED / WIFSIGNALED / WIFSTOPPED
		// A negative code means "killed by -code": encode it the way a
		// real kernel does, so the shell can say "Terminated" and set
		// $? to 128+signal.
		let exited = (code: number): number =>
			code < 0 ? ((-code) & 0x7f) : ((code & 0xff) << 8);
		let stopped = (sig: number): number => ((sig & 0xff) << 8) | 0x7f;
		let continued = (): number => 0xffff;

		if (flag('__WAIT_DEBUG', false))
			console.log('[wait4] pid=' + pid + ' options=' + options + ' children=' +
				this.children.map((c) => c.pid + ':' + c.state).join(','));
		let wantsStopped = (options & 2) !== 0;    // WUNTRACED
		let wantsContinued = (options & 8) !== 0;  // WCONTINUED
		let nohang = (options & 1) !== 0;          // WNOHANG

		let tryOnce = (): boolean => {
			for (let i = 0; i < this.children.length; i++) {
				let child = this.children[i];
				if (pid !== -1 && pid !== 0 && child.pid !== pid)
					continue;

				if (child.state === TaskState.Zombie) {
					let status = exited(child.exitCode);
					// reap the zombie before telling the parent
					this.kernel.wait(child.pid);
					this.children.splice(i, 1);
					cb(child.pid, status, null);
					return true;
				}

				if (child.state === TaskState.Stopped) {
					// report the stop once, and keep the child around:
					// it can be continued later
					if (wantsStopped && !child.stopReported) {
						child.stopReported = true;
						cb(child.pid, stopped(child.stopSignal), null);
						return true;
					}
					continue;
				}
			}
			return false;
		};

		if (tryOnce())
			return;

		// nothing to report right now
		if (nohang) {
			cb(0, 0, null);
			return;
		}

		if (!this.children.length) {
			cb(-constants.ECHILD);
			return;
		}

		this.waitQueue.push([pid, options, cb]);
	}


	childStopped(pid: number, sig: number): void {
		// wake up anyone in wait4() so they can see WIFSTOPPED
		let queue = this.waitQueue;
		this.waitQueue = [];
		for (let i = 0; i < queue.length; i++)
			this.wait4.apply(this, queue[i]);
	}

	childContinued(pid: number): void {
		let queue = this.waitQueue;
		this.waitQueue = [];
		for (let i = 0; i < queue.length; i++)
			this.wait4.apply(this, queue[i]);
	}

	childDied(pid: number, code: number): void {
		if (!this.waitQueue.length) {
			this.signal('child', [pid, code, 0]);
			return;
		}

		// FIXME: this is naiive, and can be optimized
		let queue = this.waitQueue;
		this.waitQueue = [];
		for (let i = 0; i < queue.length; i++) {
			this.wait4.apply(this, queue[i]);
		}

		// TODO: sigchld is IGN by default.
		//this.signal('child', [pid, code, 0]);
	}

	signal(name: string, args: any[], transferrable?: any[]): void {
		// TODO: signal mask
		this.schedule(
			{
				id: -1,
				name: name,
				args: args,
			},
			transferrable);
	}

	// run is called by the kernel when we are selected to run by
	// the scheduler
	schedule(msg: SyscallResult, transferrable?: any[]): void {
		// this may happen if we have an async thing that
		// eventually results in a syscall response, but we've
		// killed the process in the meantime.
		if (this.state === TaskState.Zombie)
			return;

		this.state = TaskState.Running;

		if (STRACE) {
			let add = ' ';
			if (msg.args && msg.args.length > 1) {
				if (msg.args[1].constructor !== Uint8Array)
					add += msg.args[1];
				else
					add += msg.args[1].byteLength;
			}
			console.log('[' + this.pid + '|' + msg.id + '] \tDONE' + add); // ' + JSON.stringify(msg));
		}
		this.worker.postMessage(msg, transferrable || []);
	}

	/**
	 * Identity, learned at exec time.
	 *
	 * Two rules, both of which a Unix would call setuid:
	 *   * /bin/login and /usr/bin/su run as root, because they are the
	 *     programs that authenticate; they then start the account's shell
	 *     with BROWSIX_UID/GID naming the identity it earned.
	 *   * any other program inherits its parent's identity.  Honouring
	 *     BROWSIX_UID for everybody would have made `BROWSIX_UID=0 sh` a
	 *     complete bypass of the permission bits.
	 */
	applyIdentity(): void {
		const num = (v: any, dflt: number): number => {
			const n = parseInt(v, 10);
			return isFinite(n) ? n : dflt;
		};
		const parent = this.parent;
		const env = this.env || {};
		if (SETUID_PROGRAMS.indexOf(this.exePath) >= 0) {
			this.uid = 0;
			this.gid = 0;
			return;
		}
		if (!parent) {
			this.uid = num(env['BROWSIX_UID'], DEFAULT_UID);
			this.gid = num(env['BROWSIX_GID'], DEFAULT_GID);
			return;
		}
		if (parent.uid === 0) {
			this.uid = num(env['BROWSIX_UID'], 0);
			this.gid = num(env['BROWSIX_GID'], 0);
			return;
		}
		this.uid = parent.uid;
		this.gid = parent.gid;
	}

	exit(code: number): void {
		this.state = TaskState.Zombie;
		this.exitCode = code;

		this.onRunnable = undefined;
		this.blobUrl = undefined;

		// only show perf information for emscripten programs for now
		// if (this.timeFirstMsg) {
		// 	let exit = performance.now();
		// 	console.log('' + this.pid + ' real: ' + (exit - this.timeWorkerStart));
		// 	console.log('' + this.pid + ' init: ' + (this.timeFirstMsg - this.timeWorkerStart));
		// 	console.log('' + this.pid + ' sys:  ' + this.timeSyscallTotal);
		// }

		for (let n in this.files) {
			if (!this.files.hasOwnProperty(n))
				continue;
			if (this.files[n]) {
				this.files[n].unref();
				this.files[n] = undefined;
			}
		}

		if (this.worker) {
			this.worker.onmessage = undefined;
			this.worker.terminate();
			this.worker = undefined;
		}

		this.sheap = null;
		this.heapu8 = null;
		this.heap32 = null;

		// our children are now officially orphans.  re-parent them,
		// if possible
		for (let i = 0; i < this.children.length; i++) {
			let child = this.children[i];
			child.parent = this.parent;
			// A child that is already a zombie can never be waited
			// for again: the new parent (the shell) only waits for
			// processes it forked itself, so the entry would sit in
			// the process table forever.  `time ls` leaves exactly
			// this behind -- it forks ls, sees it exit through the
			// SIGCHLD path and exits without calling wait4.
			if (child.state === TaskState.Zombie)
				this.kernel.wait(child.pid);
		}

		if (this.parent)
			this.parent.childDied(this.pid, code);

		if (this.onExit)
			this.onExit(this.pid, this.exitCode);

		// if we have no parent, and there is no init process yet to
		// reparent to, reap the zombies ourselves.
		if (!this.parent)
			this.kernel.wait(this.pid);

	}

	private nextMsgId(): number {
		return ++this.msgIdSeq;
	}

	private syscallHandler(ev: MessageEvent): void {
		try {
			this.handleMessage(ev);
		} catch (e) {
			console.error('[kernel] message handling threw:', e);
		}
	}

	private handleMessage(ev: MessageEvent): void {
		// TODO: there is probably a better way to handle this :\
		if (ev.data.trap) {
			this.syncSyscallStart = performance.now();
			this.syncSyscall(ev.data.trap, ev.data.args);
			return;
		}

		let syscall = Syscall.From(this, ev);
		if (!syscall) {
			console.log('bad syscall message, dropping');
			return;
		}

		// we might have queued up some messages from a process
		// that is no longer considered alive - silently discard
		// them if that is the case.
		if (this.state === TaskState.Zombie)
			return;

		this.state = TaskState.Interruptable;

		// many syscalls influence not just the state
		// maintained in this task structure, but state in the
		// kernel.  To easily capture this, route all syscalls
		// into the kernel, which may call back into this task
		// if need be.
		this.kernel.doSyscall(syscall);
	}
}

export interface BootCallback {
	(err: any, kernel: IKernel): void;
}

export interface BootArgs {
	fsType?: string;
	fsArgs?: any[];
	ttyParent?: Element;
	readOnly?: boolean;
	useLocalStorage?: boolean;
}

export function Boot(fsType: string, fsArgs: any[], cb: BootCallback, args: BootArgs = {}): void {
	let writableLayer: any = null;
	let browserfs: any = {};
	bfs.install(browserfs);
	// this is the 'Buffer' in the file-level/module scope above.
	Buffer = browserfs.Buffer;
	if (typeof window !== 'undefined' && !(<any>window).Buffer) {
		(<any>window).Buffer = browserfs.Buffer;
	}
	let rootConstructor: any = (<any>bfs).FileSystem[fsType];
	if (!rootConstructor) {
		setImmediate(cb, 'unknown FileSystem type: ' + fsType);
		return;
	}
	// a packed image arrives as a plain Uint8Array; ZipFS wants a Buffer
	fsArgs = fsArgs.map((a: any) => {
		if (a instanceof Uint8Array && !(a instanceof ArrayBuffer))
			return browserfs.Buffer.from ? browserfs.Buffer.from(a) : new browserfs.Buffer(a);
		return a;
	});
	let asyncRoot = new (Function.prototype.bind.apply(rootConstructor, [null].concat(fsArgs)));
	asyncRoot.supportsSynch = function(): boolean { return false; };

	function finishInit(root: any, err: any): void {
		if (err) {
			cb(err, undefined);
			return;
		}
		BootWith(root, cb, args, writableLayer);
	}

	if (args.readOnly) {
		if (asyncRoot.initialize) {
			asyncRoot.initialize(finishInit.bind(this, asyncRoot));
		} else {
			finishInit(asyncRoot, null);
		}
	} else {
		if (asyncRoot.initialize) {
			asyncRoot.initialize((err: any) => {
				if (err) {
					cb(err, undefined);
					return;
				}
				let writable = args.useLocalStorage ? new bfs.FileSystem['LocalStorage']() : new bfs.FileSystem['InMemory']();
				writableLayer = writable;
				let overlaid = new bfs.FileSystem['OverlayFS'](writable, asyncRoot);
				overlaid.initialize(finishInit.bind(this, overlaid));
			});
		} else {
			let writable = args.useLocalStorage ? new bfs.FileSystem['LocalStorage']() : new bfs.FileSystem['InMemory']();
			writableLayer = writable;
			let overlaid = new bfs.FileSystem['OverlayFS'](writable, asyncRoot);
			overlaid.initialize(finishInit.bind(this, overlaid));
		}
	}
}

export function BootWith(rootFs: any, cb: BootCallback, args: BootArgs = {}, writableFs?: any): void {
	let nCPUs = 1;

	let browserfs: any = {};
	bfs.install(browserfs);
	// this is the 'Buffer' in the file-level/module scope above.
	Buffer = browserfs.Buffer;
	if (typeof window !== 'undefined' && !(<any>window).Buffer) {
		(<any>window).Buffer = browserfs.Buffer;
	}

	bfs.initialize(rootFs);
	let fs = bfs.BFSRequire('fs');
	let k = new Kernel(fs, nCPUs, args);
	// the permission/link table has to be in memory before the console
	// starts, or the first `ls -l` would show the defaults
	k.loadFsMeta(() => {
		k.startPersistence();
		// FIXME: this is for debugging purposes
		(<any>window).kernel = k;
		setImmediate(cb, null, k);
	});
}

export function BrowsixFSes(): any {
	return (<any>bfs).FileSystem;
}

/**
 * Boot from a packed image (dist/fs.data, a stored ZIP).
 *
 * The platform only allows whitelisted file extensions, and the image is
 * full of extensionless files, so the whole tree ships as one .data blob.
 * One XHR instead of ~150, and it works under any sub-path.
 */
export function BootZip(url: string, cb: BootCallback, args: BootArgs = {}): void {
	let req = new XMLHttpRequest();
	req.open('GET', url, true);
	req.responseType = 'arraybuffer';
	// report progress while the image downloads (it is ~7 MB)
	if (args && typeof (<any>args).onProgress === 'function')
		req.onprogress = function (ev: any): void {
			try {
				if (ev.lengthComputable)
					(<any>args).onProgress(ev.loaded, ev.total);
			} catch (e) { /* ignore */ }
		};
	req.onreadystatechange = function (): void {
		if (req.readyState !== 4)
			return;
		if (req.status !== 200 && req.status !== 0) {
			cb('cannot load ' + url + ' (' + req.status + ')', undefined);
			return;
		}
		try {
			let bytes = new Uint8Array(req.response);
			// browserfs lives inside Boot(); construct the module there by
			// handing over the raw bytes through a tiny loader
			Boot('ZipFS', [bytes], cb, args);
		} catch (e) {
			cb('cannot read ' + url + ': ' + e, undefined);
		}
	};
	req.send();
}

// install our Boot method in the global scope
if (typeof window !== 'undefined') {
	(<any>window).Boot = Boot;
	(<any>window).BootZip = BootZip;
	(<any>window).BootWith = BootWith;
	(<any>window).BrowsixFSes = BrowsixFSes;
}

export function isTtyFile(f: any): f is TtyFile {
	return f instanceof TtyFile;
}

function taskStateName(state: number): string {
	switch (state) {
		case TaskState.Starting: return 'starting';
		case TaskState.Running: return 'running';
		case TaskState.Interruptable: return 'waiting';
		case TaskState.Zombie: return 'zombie';
		case TaskState.Stopped: return 'stopped';
	}
	return 'unknown';
}

function taskCommandLine(t: Task): string {
	let args = t.args || [];
	let out = '';
	for (let i = 0; i < args.length; i++) {
		if (i) out += ' ';
		out += args[i].indexOf(' ') >= 0 ? JSON.stringify(args[i]) : args[i];
	}
	return out || t.exePath || '?';
}

const SIGNAL_NAMES: {[name: string]: number} = {
	HUP: 1, INT: 2, QUIT: 3, ILL: 4, ABRT: 6, KILL: 9, USR1: 10, SEGV: 11,
	USR2: 12, PIPE: 13, ALRM: 14, TERM: 15, STKFLT: 16, CHLD: 17, CONT: 18,
	STOP: 19, TSTP: 20, TTIN: 21, TTOU: 22, URG: 23, XCPU: 24, XFSZ: 25,
	WINCH: 28,
};

export function parseSignal(s: string): number {
	let up = s.toUpperCase().replace(/^SIG/, '');
	if (SIGNAL_NAMES[up] !== undefined)
		return SIGNAL_NAMES[up];
	let n = parseInt(s, 10);
	return isNaN(n) ? 0 : n;
}
