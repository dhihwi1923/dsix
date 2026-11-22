// Host layer for real WebAssembly programs (WASI imports, emscripten
// standalone output).  Prepended to nothing: the module bytes are inlined
// as base64 by scripts/build-wasm.mjs, this file is the whole worker.
//
// The module gets a private (non-shared) memory and we stage syscall
// buffers through a small SharedArrayBuffer.  A shared memory would be
// nicer (zero copies) but every sysroot object would have to be rebuilt
// with atomics; copying through a 64 KiB window costs microseconds and
// keeps the toolchain stock.
(function (global) {
	'use strict';

	var HEAP_SIZE = __HEAP_SIZE__;
	var STAGE = 65536;
	var DATA = 64;              // staging area, after the wait word

	var sab = new SharedArrayBuffer(STAGE);
	var s8 = new Uint8Array(sab);
	var s32 = new Int32Array(sab);
	var waitOff = 0;

	var memory = null;
	var heap8 = null;

	// ---------------------------------------------------------- syscalls
	var msgId = 1;
	var outstanding = {};
	var signalHandlers = {};
	var syncMsg = { trap: 0, args: [0, 0, 0, 0, 0, 0] };

	function post(id, name, args) {
		global.postMessage({ id: id, name: name, args: args });
	}

	function onMessage(ev) {
		var msg = ev.data;
		if (!msg) return;
		if (msg.name) {
			var hs = signalHandlers[msg.name];
			if (hs) for (var i = 0; i < hs.length; i++) hs[i](msg);
			return;
		}
		var cb = outstanding[msg.id];
		if (cb) { delete outstanding[msg.id]; cb.apply(undefined, msg.args || []); }
	}

	function syscallAsync(cb, name, args) {
		var id = msgId++;
		if (cb) outstanding[id] = cb;
		post(id, name, args);
	}

	function syscallSync(trap, a1, a2, a3, a4, a5, a6) {
		syncMsg.trap = trap;
		syncMsg.args[0] = a1 | 0; syncMsg.args[1] = a2 | 0; syncMsg.args[2] = a3 | 0;
		syncMsg.args[3] = a4 | 0; syncMsg.args[4] = a5 | 0; syncMsg.args[5] = a6 | 0;
		global.postMessage(syncMsg);
		Atomics.wait(s32, waitOff >> 2, 0);
		Atomics.store(s32, waitOff >> 2, 0);
		return Atomics.load(s32, (waitOff >> 2) + 1) | 0;
	}

	global.onmessage = onMessage;

	// ------------------------------------------------------------ WASI
	var ESUCCESS = 0, EBADF = 8, EINVAL = 28, ENOSYS = 52;

	function toWasi(ret) {
		if (ret >= 0) return ESUCCESS;
		switch (-ret) {
			case 1: return 63;
			case 2: return 44;
			case 9: return 8;
			case 12: return 48;
			case 13: return 2;
			case 17: return 20;
			case 20: return 54;
			case 21: return 31;
			case 22: return 28;
			case 28: return 51;
			case 32: return 64;
			case 30: return 69;
			default: return ENOSYS;
		}
	}

	function u32(p) { return heap8[p] | (heap8[p + 1] << 8) | (heap8[p + 2] << 16) | (heap8[p + 3] << 24); }
	function setU32(p, v) {
		heap8[p] = v & 255; heap8[p + 1] = (v >> 8) & 255;
		heap8[p + 2] = (v >> 16) & 255; heap8[p + 3] = (v >>> 24) & 255;
	}
	function setU64(p, v) {
		setU32(p, v >>> 0);
		setU32(p + 4, Math.floor(v / 4294967296));
	}

	var enc = new TextEncoder();
	var dec = new TextDecoder('utf-8');

	// copy a NUL-terminated string from module memory into the staging area
	function stagePath(ptr) {
		var n = 0;
		while (heap8[ptr + n] !== 0 && n < STAGE - DATA - 1) n++;
		s8.set(heap8.subarray(ptr, ptr + n), DATA);
		s8[DATA + n] = 0;
		return DATA;
	}

	var argv = ['a.out'];
	var env = {};

	var wasi = {};

	wasi.fd_write = function (fd, iovs, iovsLen, nwritten) {
		var total = 0;
		for (var i = 0; i < iovsLen; i++) {
			var ptr = u32(iovs + i * 8);
			var len = u32(iovs + i * 8 + 4);
			if (!len) continue;
			var room = STAGE - DATA;
			if (len > room) len = room;
			s8.set(heap8.subarray(ptr, ptr + len), DATA);
			var ret = syscallSync(4, fd, DATA, len, 0, 0, 0);
			if (ret < 0) return toWasi(ret);
			total += ret;
			if (ret < len) break;
		}
		setU32(nwritten, total);
		return ESUCCESS;
	};

	wasi.fd_read = function (fd, iovs, iovsLen, nread) {
		var total = 0;
		for (var i = 0; i < iovsLen; i++) {
			var ptr = u32(iovs + i * 8);
			var len = u32(iovs + i * 8 + 4);
			if (!len) continue;
			var room = STAGE - DATA;
			if (len > room) len = room;
			var ret = syscallSync(3, fd, DATA, len, 0, 0, 0);
			if (ret < 0) return toWasi(ret);
			if (ret > 0) heap8.set(s8.subarray(DATA, DATA + ret), ptr);
			total += ret;
			if (ret < len) break;
		}
		setU32(nread, total);
		return ESUCCESS;
	};

	wasi.fd_close = function (fd) { return toWasi(syscallSync(6, fd, 0, 0, 0, 0, 0)); };

	wasi.fd_seek = function (fd, offLo, offHi, whence, out) {
		// the kernel writes the new offset into the staging area
		var ret = syscallSync(140, fd, offHi, offLo, 8, whence, 0);
		if (ret < 0) return toWasi(ret);
		// the kernel stores a 32-bit offset; sign-extend it for WASI's i64
		var off = s32[2] | 0;
		setU32(out, off >>> 0);
		setU32(out + 4, off < 0 ? 0xffffffff : 0);
		return ESUCCESS;
	};

	wasi.fd_fdstat_get = function (fd, out) {
		heap8[out] = fd < 3 ? 2 : 4;
		heap8[out + 1] = 0;
		setU64(out + 8, 0xffffffffffffffff);
		setU64(out + 16, 0xffffffffffffffff);
		return ESUCCESS;
	};
	wasi.fd_fdstat_set_flags = function () { return ESUCCESS; };
	wasi.fd_prestat_get = function () { return EBADF; };
	wasi.fd_prestat_dir_name = function () { return EBADF; };

	wasi.path_open = function (dirfd, dirflags, pathPtr, pathLen, oflags,
		rightsBase, rightsInherit, fdflags, outFd) {
		var at = stagePath(pathPtr);
		var flags = 0;
		if (oflags & 1) flags |= 64;
		if (oflags & 2) flags |= 65536;
		if (oflags & 4) flags |= 128;
		if (oflags & 8) flags |= 512;
		if (fdflags & 1) flags |= 1024;
		var ret = syscallSync(5, at, flags, 0o666, 0, 0, 0);
		if (ret < 0) return toWasi(ret);
		setU32(outFd, ret);
		return ESUCCESS;
	};

	wasi.path_unlink_file = function (dirfd, ptr, len) {
		return toWasi(syscallSync(10, stagePath(ptr), 0, 0, 0, 0, 0));
	};
	wasi.path_create_directory = function (dirfd, ptr, len) {
		return toWasi(syscallSync(39, stagePath(ptr), 0o777, 0, 0, 0, 0));
	};
	wasi.path_remove_directory = function (dirfd, ptr, len) {
		return toWasi(syscallSync(40, stagePath(ptr), 0, 0, 0, 0, 0));
	};

	wasi.args_sizes_get = function (argcPtr, bufSizePtr) {
		setU32(argcPtr, argv.length);
		var n = 0;
		for (var i = 0; i < argv.length; i++) n += enc.encode(argv[i]).length + 1;
		setU32(bufSizePtr, n);
		return ESUCCESS;
	};

	wasi.args_get = function (argvPtr, bufPtr) {
		var p = bufPtr;
		for (var i = 0; i < argv.length; i++) {
			var b = enc.encode(argv[i]);
			heap8.set(b, p);
			heap8[p + b.length] = 0;
			setU32(argvPtr + i * 4, p);
			p += b.length + 1;
		}
		return ESUCCESS;
	};

	function envList() {
		var out = [];
		for (var k in env) out.push(k + '=' + env[k]);
		return out;
	}

	wasi.environ_sizes_get = function (countPtr, bufSizePtr) {
		var list = envList();
		setU32(countPtr, list.length);
		var n = 0;
		for (var i = 0; i < list.length; i++) n += enc.encode(list[i]).length + 1;
		setU32(bufSizePtr, n);
		return ESUCCESS;
	};

	wasi.environ_get = function (envPtr, bufPtr) {
		var list = envList();
		var p = bufPtr;
		for (var i = 0; i < list.length; i++) {
			var b = enc.encode(list[i]);
			heap8.set(b, p);
			heap8[p + b.length] = 0;
			setU32(envPtr + i * 4, p);
			p += b.length + 1;
		}
		return ESUCCESS;
	};

	wasi.clock_time_get = function (id, precision, out) {
		setU64(out, Math.floor(Date.now() * 1e6));
		return ESUCCESS;
	};

	wasi.clock_res_get = function (id, out) { setU64(out, 1000000); return ESUCCESS; };

	wasi.random_get = function (ptr, len) {
		var b = heap8.subarray(ptr, ptr + len);
		if (global.crypto && global.crypto.getRandomValues) {
			for (var i = 0; i < b.length; i += 65536)
				global.crypto.getRandomValues(b.subarray(i, Math.min(b.length, i + 65536)));
		}
		return ESUCCESS;
	};

	wasi.proc_exit = function (code) {
		syscallSync(252, code | 0, 0, 0, 0, 0, 0);
		for (;;) {}
	};

	wasi.sched_yield = function () { return ESUCCESS; };

	wasi.poll_oneoff = function (inPtr, outPtr, nsubs, nevents) {
		setU32(nevents, 0);
		return ESUCCESS;
	};

	// ------------------------------------------------------------ start
	var initDone = false;

	function start() {
		var bin = Uint8Array.from(atob(__WASM_B64__), function (c) { return c.charCodeAt(0); });
		var mod = new WebAssembly.Module(bin);
		memory = new WebAssembly.Memory({ initial: HEAP_SIZE / 65536, maximum: HEAP_SIZE / 65536 });
		heap8 = new Uint8Array(memory.buffer);
		var inst = new WebAssembly.Instance(mod, {
			env: {
				memory: memory,
				abort: function () { syscallSync(252, 134, 0, 0, 0, 0, 0); },
				emscripten_resize_heap: function () { return 0; },
			},
			wasi_snapshot_preview1: wasi,
		});
		var e = inst.exports;
		if (typeof e._start === 'function') e._start();
		else if (typeof e.main === 'function') e.main(0, 0, 0);
		else syscallSync(252, 1, 0, 0, 0, 0, 0);
	}

	signalHandlers['init'] = [function (data) {
		argv = (data.args[0] || ['a.out']).slice();
		env = data.args[1] || {};
		initDone = true;
		// heap8 does not exist yet (the module is instantiated after we
		// know the mode), so args are marshalled later, on demand
		syscallAsync(function () { start(); }, 'personality', [0x80, sab, waitOff]);
	}];
})(typeof self !== 'undefined' ? self : globalThis);
