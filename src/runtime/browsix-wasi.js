// Host layer for C programs compiled by Emscripten into pure-WASI
// wasm2js JavaScript.  Prepended to the generated program (see
// scripts/build-c.mjs); the program itself is the rest of the file.
//
// Two edits are made to the Emscripten output:
//   1. `var buffer = new ArrayBuffer(N)` becomes a SharedArrayBuffer, so
//      every pointer the C program hands us is already an offset into the
//      memory the kernel can read and write (sync syscalls work on it).
//   2. `var wasmImports = {...}` becomes our WASI implementation below.
//
// The kernel makes progress on the main thread while this worker blocks in
// Atomics.wait, then writes the result into the shared heap and wakes us,
// so ordinary blocking C code (read/printf) works.
(function (global) {
	'use strict';

	// HEAP_SIZE is the module's memory size, filled in at build time.
	var HEAP_SIZE = __HEAP_SIZE__;
	// extra space the C program never sees: syscall wait word + scratch
	var RESERVE = 65536;

	if (typeof SharedArrayBuffer === 'undefined') {
		var msg = 'this C program is compiled to WebAssembly and needs ' +
			'SharedArrayBuffer (COOP/COEP). JavaScript tools work without it.\n';
		try { global.postMessage({ id: 0, name: 'print', args: [msg] }); } catch (e) {}
		if (global.console) global.console.error(msg);
		throw new Error('SharedArrayBuffer unavailable');
	}
	var sab = new SharedArrayBuffer(HEAP_SIZE + RESERVE);
	var heap8 = new Uint8Array(sab);
	var heap32 = new Int32Array(sab);
	var waitOff = HEAP_SIZE;        // kernel stores ret + status here
	var scratch = waitOff + 64;     // paths and small structs we hand over

	global.__browsixHeap = sab;

	// ---------------------------------------------------------- syscalls
	var msgId = 1;
	var outstanding = {};
	var signalHandlers = {};
	var syncMsg = { trap: 0, args: [0, 0, 0, 0, 0, 0] };

	function post(id, name, args, transfer) {
		var msg = { id: id, name: name, args: args };
		if (transfer) global.postMessage(msg, transfer);
		else global.postMessage(msg);
	}

	function onMessage(ev) {
		var msg = ev.data;
		if (!msg) return;
		// signals ('init', 'signal2', ...) are named, everything else is
		// the reply to a syscall we made
		if (msg.name) {
			var hs = signalHandlers[msg.name];
			if (hs) for (var i = 0; i < hs.length; i++) hs[i](msg);
			return;
		}
		var cb = outstanding[msg.id];
		if (cb) {
			delete outstanding[msg.id];
			cb.apply(undefined, msg.args || []);
		}
	}

	function syscallAsync(cb, name, args, transfer) {
		var id = msgId++;
		if (cb) outstanding[id] = cb;
		post(id, name, args, transfer);
	}

	// Blocks this worker until the kernel answers.  The kernel is on the
	// main thread, so it can keep running while we are parked here; it
	// writes the result into the shared heap and wakes us up.
	function syscallSync(trap, a1, a2, a3, a4, a5, a6) {
		syncMsg.trap = trap;
		syncMsg.args[0] = a1 | 0;
		syncMsg.args[1] = a2 | 0;
		syncMsg.args[2] = a3 | 0;
		syncMsg.args[3] = a4 | 0;
		syncMsg.args[4] = a5 | 0;
		syncMsg.args[5] = a6 | 0;
		global.postMessage(syncMsg);
		Atomics.wait(heap32, waitOff >> 2, 0);
		Atomics.store(heap32, waitOff >> 2, 0);
		return Atomics.load(heap32, (waitOff >> 2) + 1) | 0;
	}
	global.onmessage = onMessage;

	// ------------------------------------------------------- WASI helpers
	var ESUCCESS = 0, EBADF = 8, EINVAL = 28, ENOSYS = 52, ENOENT = 44;

	var utf8enc = new TextEncoder();
	var utf8dec = new TextDecoder('utf-8');

	function bytesAt(ptr, len) {
		return heap8.subarray(ptr, ptr + len);
	}

	function writeU32(ptr, v) {
		heap32[ptr >> 2] = v | 0;
	}
	function readU32(ptr) {
		return heap32[ptr >> 2] | 0;
	}
	function writeU64(ptr, v) {
		writeU32(ptr, v >>> 0);
		writeU32(ptr + 4, Math.floor(v / 4294967296));
	}

	function putString(str) {
		var b = utf8enc.encode(str);
		if (b.length + 1 > RESERVE - 128) b = b.subarray(0, RESERVE - 129);
		heap8.set(b, scratch);
		heap8[scratch + b.length] = 0;
		return scratch;
	}

	// errno translation: the kernel returns -errno, WASI wants a positive
	// errno; the numbering only agrees by accident, so map what we can.
	function toWasi(ret) {
		if (ret >= 0) return ESUCCESS;
		var e = -ret;
		// WASI errno numbers (wasi-libc errno.h) differ from Linux's
		switch (e) {
			case 1: return 63;   // EPERM
			case 2: return 44;   // ENOENT
			case 9: return 8;    // EBADF
			case 12: return 48;  // ENOMEM
			case 13: return 2;   // EACCES
			case 17: return 20;  // EEXIST
			case 20: return 54;  // ENOTDIR
			case 21: return 31;  // EISDIR
			case 22: return 28;  // EINVAL
			case 28: return 51;  // ENOSPC
			case 32: return 64;  // EPIPE
			case 30: return 69;  // EROFS
			default: return 52;  // ENOSYS
		}
	}

	// ----------------------------------------------------------- WASI API
	var wasi = {};

	wasi.fd_write = function (fd, iovs, iovsLen, nwritten) {
		var total = 0;
		for (var i = 0; i < iovsLen; i++) {
			var ptr = readU32(iovs + i * 8);
			var len = readU32(iovs + i * 8 + 4);
			if (!len) continue;
			var ret = syscallSync(4, fd, ptr, len, 0, 0, 0);
			if (ret < 0) return toWasi(ret);
			total += ret;
			if (ret < len) break;
		}
		writeU32(nwritten, total);
		return ESUCCESS;
	};

	wasi.fd_read = function (fd, iovs, iovsLen, nread) {
		var total = 0;
		for (var i = 0; i < iovsLen; i++) {
			var ptr = readU32(iovs + i * 8);
			var len = readU32(iovs + i * 8 + 4);
			if (!len) continue;
			var ret = syscallSync(3, fd, ptr, len, 0, 0, 0);
			if (ret < 0) return toWasi(ret);
			total += ret;
			if (ret < len) break;
		}
		writeU32(nread, total);
		return ESUCCESS;
	};

	wasi.fd_close = function (fd) {
		return toWasi(syscallSync(6, fd, 0, 0, 0, 0, 0));
	};

	wasi.fd_seek = function (fd, offLo, offHi, whence, out) {
		var ret = syscallSync(140, fd, offHi, offLo, out, whence, 0);
		return toWasi(ret);
	};

	wasi.fd_fdstat_get = function (fd, out) {
		// filetype + fdflags + rights (2 x u64)
		var isatty = fd < 3;
		heap8[out] = isatty ? 2 : 4;   // CHARACTER_DEVICE / REGULAR_FILE
		heap8[out + 1] = 0;            // fdflags
		writeU64(out + 8, 0xffffffffffffffff);
		writeU64(out + 16, 0xffffffffffffffff);
		return ESUCCESS;
	};

	wasi.fd_fdstat_set_flags = function (fd, flags) {
		return ESUCCESS;
	};

	// no preopened directories: libc stops scanning on EBADF
	wasi.fd_prestat_get = function (fd, out) {
		return EBADF;
	};
	wasi.fd_prestat_dir_name = function (fd, path, len) {
		return EBADF;
	};

	wasi.path_open = function (dirfd, dirflags, pathPtr, pathLen, oflags,
		rightsBase, rightsInherit, fdflags, outFd) {
		var path = utf8dec.decode(bytesAt(pathPtr, pathLen));
		var at = putString(path);
		var flags = 0;
		if (oflags & 1) flags |= 64;        // CREAT -> O_CREAT
		if (oflags & 2) flags |= 65536;     // DIRECTORY -> O_DIRECTORY
		if (oflags & 4) flags |= 128;       // EXCL -> O_EXCL
		if (oflags & 8) flags |= 512;       // TRUNC -> O_TRUNC
		if (fdflags & 1) flags |= 1024;     // APPEND -> O_APPEND
		if (!(oflags & 1) && !(oflags & 8) && !(fdflags & 1) && !(oflags & 2))
			flags |= 0;                     // read
		var ret = syscallSync(5, at, flags, 0o666, 0, 0, 0);
		if (ret < 0) return toWasi(ret);
		writeU32(outFd, ret);
		return ESUCCESS;
	};

	wasi.path_filestat_get = function (dirfd, flags, pathPtr, pathLen, out) {
		var path = utf8dec.decode(bytesAt(pathPtr, pathLen));
		var at = putString(path);
		var st = scratch + 4096;
		var ret = syscallSync(195, at, st, 0, 0, 0, 0);  // stat64
		if (ret < 0) return toWasi(ret);
		// wasi filestat: dev(u64) ino(u64) filetype(u8) nlink(u64)
		//                size(u64) atim mtim ctim
		var mode = readU32(st + 16);   // struct stat: st_mode at +16
		var sizeHi = readU32(st + 44), sizeLo = readU32(st + 48);
		writeU32(out, 0); writeU32(out + 4, 0);
		writeU32(out + 8, 0); writeU32(out + 12, 0);
		heap8[out + 16] = (mode & 0o170000) === 0o040000 ? 3 : 4;
		writeU32(out + 24, 1);
		writeU32(out + 32, sizeLo); writeU32(out + 36, sizeHi);
		return ESUCCESS;
	};

	wasi.fd_filestat_get = function (fd, out) {
		var st = scratch + 4096;
		var ret = syscallSync(197, fd, st, 0, 0, 0, 0);  // fstat64
		if (ret < 0) return toWasi(ret);
		var mode = readU32(st + 16);
		writeU32(out, 0); writeU32(out + 4, 0);
		writeU32(out + 8, 0); writeU32(out + 12, 0);
		heap8[out + 16] = fd < 3 ? 2 : ((mode & 0o170000) === 0o040000 ? 3 : 4);
		writeU32(out + 24, 1);
		writeU32(out + 32, readU32(st + 48)); writeU32(out + 36, readU32(st + 44));
		return ESUCCESS;
	};

	wasi.path_unlink_file = function (dirfd, pathPtr, pathLen) {
		var at = putString(utf8dec.decode(bytesAt(pathPtr, pathLen)));
		return toWasi(syscallSync(10, at, 0, 0, 0, 0, 0));
	};
	wasi.path_create_directory = function (dirfd, pathPtr, pathLen) {
		var at = putString(utf8dec.decode(bytesAt(pathPtr, pathLen)));
		return toWasi(syscallSync(39, at, 0o777, 0, 0, 0, 0));
	};
	wasi.path_remove_directory = function (dirfd, pathPtr, pathLen) {
		var at = putString(utf8dec.decode(bytesAt(pathPtr, pathLen)));
		return toWasi(syscallSync(40, at, 0, 0, 0, 0, 0));
	};
	wasi.path_rename = function (oldDirFd, oldPtr, oldLen, newDirFd, newPtr, newLen) {
		var a = putString(utf8dec.decode(bytesAt(oldPtr, oldLen)));
		var b = putString(utf8dec.decode(bytesAt(newPtr, newLen)));
		return toWasi(syscallSync(38, a, b, 0, 0, 0, 0));
	};

	wasi.args_sizes_get = function (argcPtr, bufSizePtr) {
		writeU32(argcPtr, argv.length);
		var n = 0;
		for (var i = 0; i < argv.length; i++) n += utf8enc.encode(argv[i]).length + 1;
		writeU32(bufSizePtr, n);
		return ESUCCESS;
	};

	wasi.args_get = function (argvPtr, bufPtr) {
		var p = bufPtr;
		for (var i = 0; i < argv.length; i++) {
			var b = utf8enc.encode(argv[i]);
			heap8.set(b, p);
			heap8[p + b.length] = 0;
			writeU32(argvPtr + i * 4, p);
			p += b.length + 1;
		}
		return ESUCCESS;
	};

	wasi.environ_sizes_get = function (countPtr, bufSizePtr) {
		var keys = [];
		for (var k in env) keys.push(k + '=' + env[k]);
		writeU32(countPtr, keys.length);
		var n = 0;
		for (var i = 0; i < keys.length; i++) n += utf8enc.encode(keys[i]).length + 1;
		writeU32(bufSizePtr, n);
		return ESUCCESS;
	};

	wasi.environ_get = function (envPtr, bufPtr) {
		var keys = [];
		for (var k in env) keys.push(k + '=' + env[k]);
		var p = bufPtr;
		for (var i = 0; i < keys.length; i++) {
			var b = utf8enc.encode(keys[i]);
			heap8.set(b, p);
			heap8[p + b.length] = 0;
			writeU32(envPtr + i * 4, p);
			p += b.length + 1;
		}
		return ESUCCESS;
	};

	// wasm2js splits the i64 precision argument into two i32s, so the
	// output pointer is the *fourth* parameter here (real wasm passes a
	// BigInt and keeps it third).
	wasi.clock_time_get = function (id, precLo, precHi, out) {
		if (typeof precHi !== 'number')
			out = precHi;              // tolerated: called with 3 args
		writeU64(out, Math.floor(Date.now() * 1e6));
		return ESUCCESS;
	};

	wasi.clock_res_get = function (id, out) {
		writeU64(out, 1000000);
		return ESUCCESS;
	};

	wasi.random_get = function (ptr, len) {
		var b = bytesAt(ptr, len);
		if (global.crypto && global.crypto.getRandomValues) {
			for (var i = 0; i < b.length; i += 65536)
				global.crypto.getRandomValues(b.subarray(i, Math.min(b.length, i + 65536)));
		} else {
			for (var j = 0; j < b.length; j++) b[j] = (Math.random() * 256) | 0;
		}
		return ESUCCESS;
	};

	wasi.proc_exit = function (code) {
		syscallSync(252, code | 0, 0, 0, 0, 0, 0);
		for (;;) {} // the kernel tears the worker down
	};

	wasi.sched_yield = function () { return ESUCCESS; };

	wasi.poll_oneoff = function (inPtr, outPtr, nsubs, nevents) {
		// sleeping: libc uses this for sleep()/poll()
		for (var i = 0; i < nsubs; i++) {
			var base = inPtr + i * 48;
			var userdata = readU32(base + 0), tag = heap8[base + 8];
			var timeout = readU32(base + 24) + readU32(base + 28) * 4294967296;
			if (tag === 0) { // CLOCK
				var ms = Math.floor(timeout / 1e6);
				var end = Date.now() + ms;
				while (Date.now() < end) {}
			}
		}
		writeU32(nevents, 0);
		return ESUCCESS;
	};

	// ---- Emscripten syscall layer ---------------------------------
	// A normal (non pure-WASI) build lowers open()/fcntl()/ioctl() to these
	// JS library functions, which normally go through Emscripten's MEMFS.
	// Point them at the kernel instead.  They return -errno, not WASI
	// errno, because musl expects the raw syscall convention.
	function cstr(ptr) {
		var end = ptr;
		while (heap8[end] !== 0) end++;
		// TextDecoder refuses views over a SharedArrayBuffer
		return utf8dec.decode(heap8.slice(ptr, end));
	}

	wasi.__syscall_openat = function (dirfd, path, flags, varargs) {
		var mode = varargs ? readU32(varargs) : 0;
		var ret = syscallSync(5, path, flags, mode, 0, 0, 0);
		// wasi-libc expects -wasi_errno from its syscall stubs, not the
		// Linux -errno the kernel speaks
		if (ret < 0) return -toWasi(ret);
		return ret | 0;
	};

	wasi.__syscall_fcntl64 = function (fd, cmd, varargs) {
		if (cmd === 0) {           // F_DUPFD
			var arg = varargs ? readU32(varargs) : 0;
			return syscallSync(41, fd, 0, 0, 0, 0, 0) | 0;
		}
		return 0;
	};

	wasi.__syscall_ioctl = function (fd, op, varargs) {
		return 0;
	};

	wasi.fd_sync = function () { return ESUCCESS; };

	// readlink into the module's own buffer: the heap is shared, so the
	// kernel can write straight into it
	wasi.path_readlink = function (dirfd, pathPtr, bufPtr, bufLen, outPtr) {
		var ret = syscallSync(89, pathPtr, bufPtr, bufLen, 0, 0, 0);
		if (ret < 0) return toWasi(ret);
		writeU32(outPtr, ret);
		return ESUCCESS;
	};

	// DSIX extension: the line discipline (7 = cooked, 0 = raw)
	wasi.dsix_tty_raw = function (on) {
		syscallSync(900, 0, on ? 0 : 7, 0, 0, 0, 0);
		return 0;
	};

	global.__browsix_wasi = wasi;

	// ------------------------------------------------------------ startup
	var argv = ['a.out'];
	var env = {};
	var initDone = false;
	var runtimeReady = false;

	var started = false;
	function maybeStart() {
		if (started || !initDone || !runtimeReady) return;
		started = true;
		var M = global.Module;
		try {
			if (typeof global.__browsix_run === 'function') {
				// WASI command build (MicroPython): it runs itself and
				// exits through proc_exit
				global.__browsix_run(argv);
				return;
			}
			if (!M || typeof M._main !== 'function')
				return;                    // not ready yet
			// argv lives in the reserve area, outside the module's heap
			var argc = argv.length;
			var strAt = scratch + 1024;
			var ptrs = scratch + 512;
			for (var i = 0; i < argc; i++) {
				var b = utf8enc.encode(argv[i]);
				heap8.set(b, strAt + (i * 0) + 0);
				writeU32(ptrs + i * 4, strAt);
				heap8[strAt + b.length] = 0;
				strAt += b.length + 1;
			}
			var ret = M._main(argc, ptrs, 0);
			if (typeof M._fflush === 'function')
				M._fflush(0);
			syscallSync(252, ret | 0, 0, 0, 0, 0, 0);
			return;
		} catch (e) {
			console.log('[browsix] start threw: ' + e + '\n' + (e && e.stack));
		}
		syscallSync(252, 1, 0, 0, 0, 0, 0);
	}

	// Emscripten reuses a pre-existing global `Module`, which lets us hook
	// the end of its runtime initialisation.
	global.Module = global.Module || {};
	global.Module.onRuntimeInitialized = function () {
		runtimeReady = true;
		maybeStart();
	};

	signalHandlers['init'] = [function (data) {
		var a = data.args[0] || [];
		argv = a.slice();
		env = data.args[1] || {};
		initDone = true;
		syscallAsync(function (err) {
			// now in blocking mode: syscallSync works
			maybeStart();
		}, 'personality', [0x80, sab, waitOff]);
	}];

	// the emscripten runtime calls this once the module is instantiated
	global.__browsix_runtime_ready = function () {
		runtimeReady = true;
		maybeStart();
	};
})(typeof self !== 'undefined' ? self : globalThis);
