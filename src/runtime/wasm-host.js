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

	var STAGE = 65536;
	var DATA = 64;              // staging area, after the wait word

	// The synchronous syscall channel needs shared memory, which browsers
	// only expose to cross-origin isolated pages (COOP/COEP).  Say so
	// instead of dying with a bare "SharedArrayBuffer is not defined".
	if (typeof SharedArrayBuffer === 'undefined') {
		var msg = 'this program is compiled to WebAssembly and needs ' +
			'SharedArrayBuffer, which requires the page to be cross-origin ' +
			'isolated (COOP/COEP headers).\n' +
			'In the sandboxed build, JavaScript programs still work.\n';
		try { global.postMessage({ id: 0, name: 'print', args: [msg] }); } catch (e) {}
		if (global.console) global.console.error(msg);
		throw new Error('SharedArrayBuffer unavailable');
	}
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
		var _r = Atomics.load(s32, (waitOff >> 2) + 1) | 0;
		return _r;
	}

	global.onmessage = onMessage;

	// ------------------------------------------------------------ WASI
	var ESUCCESS = 0, EBADF = 8, EINVAL = 28, ENOSYS = 52;

	function toWasi(ret) {
		if (ret >= 0) return ESUCCESS;
		switch (-ret) {
			case 1: return 63;
			case 2: return 44;
			case 4: return 27;  // EINTR: a signal interrupted the read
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
	function stagePathAt(ptr, off) {
		var n = 0;
		while (heap8[ptr + n] !== 0 && n < STAGE - off - 1) n++;
		s8.set(heap8.subarray(ptr, ptr + n), off);
		s8[off + n] = 0;
		return off;
	}
	function stagePath(ptr) { return stagePathAt(ptr, DATA); }

	var cwdCache = null;
	function kernelCwd() {
		if (cwdCache !== null) return cwdCache;
		var n = syscallSync(183, DATA, 512, 0, 0, 0, 0);
		if (n > 0) {
			// TextDecoder refuses a view over shared memory ("must not be
			// shared"), so take a copy first
			var bytes = new Uint8Array(n);
			bytes.set(s8.subarray(DATA, DATA + n));
			cwdCache = dec.decode(bytes);
		} else {
			cwdCache = '/';
		}
		return cwdCache;
	}

	// ---------------------------------------------------- path resolution
	// wasi-libc strips the leading "/" and hands us a path relative to the
	// preopen, which is "/": the program's "/etc/passwd" arrives as
	// "etc/passwd", and its "note.txt" arrives as "note.txt".  Both look
	// the same, so one of them has to be guessed.
	//
	// The guess: try the path under the kernel's cwd first (that is what a
	// relative name means), and only fall back to the root when the
	// directory the cwd-relative path lives in does not exist.  That keeps
	// "/etc/passwd" working from anywhere while making `nano note.txt` in
	// ~ create ~/note.txt instead of silently opening /note.txt.
	function stageResolved(ptr, off1, off2) {
		if (typeof off1 !== 'number') off1 = DATA;
		if (typeof off2 !== 'number') off2 = DATA + 2048;
		var n = 0;
		while (heap8[ptr + n] !== 0 && n < 1024) n++;
		var raw = String.fromCharCode.apply(null, heap8.subarray(ptr, ptr + n));

		var root = (raw.charAt(0) === '/') ? raw : '/' + raw;
		if (root.length > 1000) root = root.slice(0, 1000);
		for (var i = 0; i < root.length; i++) s8[off2 + i] = root.charCodeAt(i);
		s8[off2 + root.length] = 0;

		var cwd = kernelCwd();
		if (raw.charAt(0) === '/' || cwd === '/') {
			for (var j = 0; j < root.length; j++) s8[off1 + j] = root.charCodeAt(j);
			s8[off1 + root.length] = 0;
			return { first: off1, second: -1, firstPath: root, raw: raw };
		}
		var under = cwd + '/' + raw;
		if (under.length > 1000) under = under.slice(0, 1000);
		for (var k = 0; k < under.length; k++) s8[off1 + k] = under.charCodeAt(k);
		s8[off1 + under.length] = 0;
		return { first: off1, second: off2, firstPath: under, raw: raw };
	}

	var ENOENT = -2;

	/** Read a WASI string argument (pointer + explicit length). */
	function wasiString(ptr, len) {
		if (typeof len !== 'number' || len < 0) {
			var n = 0;
			while (heap8[ptr + n] !== 0 && n < 4096) n++;
			len = n;
		}
		return String.fromCharCode.apply(null, heap8.subarray(ptr, ptr + len));
	}

	/** Does the directory containing `path` exist? */
	function parentExists(path) {
		var i = path.lastIndexOf('/');
		var dir = (i <= 0) ? '/' : path.slice(0, i);
		for (var j = 0; j < dir.length; j++) s8[DATA + 300 + j] = dir.charCodeAt(j);
		s8[DATA + 300 + dir.length] = 0;
		return syscallSync(195, DATA + 300, DATA + 360, 0, 0, 0, 0) === 0;
	}

	/** Is "/"+name a directory?  Used only for one-component names. */
	function rootEntryIsDir(name) {
		for (var j = 0; j < name.length; j++) s8[DATA + 300 + j + 1] = name.charCodeAt(j);
		s8[DATA + 300] = 0x2f;
		s8[DATA + 300 + name.length + 1] = 0;
		var ret = syscallSync(195, DATA + 300, DATA + 360, 0, 0, 0, 0);
		if (ret !== 0) return false;
		var mode = s8[DATA + 360 + 24] | (s8[DATA + 360 + 25] << 8) |
			(s8[DATA + 360 + 26] << 16) | (s8[DATA + 360 + 27] << 24);
		return (mode & 0o170000) === 0o040000;
	}

	function tryPath(ptr, fn) {
		var p = stageResolved(ptr);
		var ret = fn(p.first);
		if (ret !== ENOENT || p.second < 0)
			return ret;

		// Decide whether this was really an absolute path with the
		// leading "/" stripped off.  Two cases:
		//   * deeper paths: the cwd-relative parent is simply not there
		//     (/etc/passwd from ~ -> ~/etc does not exist)
		//   * one-component paths: the name is also a directory at the
		//     root (/tmp) -- but a root-level *file* of the same name is
		//     NOT used, so `nano note.txt` creates note.txt in the cwd
		//     instead of opening the unrelated /note.txt
		var isDeep = p.raw.indexOf('/') >= 0;
		var fallback = isDeep ? !parentExists(p.firstPath) : rootEntryIsDir(p.raw);
		if (fallback)
			ret = fn(p.second);
		return ret;
	}

	var argv = ['a.out'];
	var env = {};
	// probed before _start: wasi-libc's isatty() believes what
	// fd_fdstat_get says, and MicroPython uses isatty(0) to decide
	// between the REPL and reading a program from stdin
	var stdinIsTty = false;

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

	wasi.fd_close = function (fd) {
		return toWasi(syscallSync(6, fd, 0, 0, 0, 0, 0));
	};

	wasi.fd_seek = function (fd, offset, whence, out) {
		// real wasm passes the i64 offset as a BigInt (wasm2js splits it
		// into two i32s, which is why the other host has a different
		// signature).  Only small offsets matter here.
		var off = (typeof offset === 'bigint') ? Number(offset) : offset;
		var lo = off | 0;
		var hi = Math.floor(off / 4294967296) | 0;
		// the kernel writes the new offset into the staging area
		var ret = syscallSync(140, fd, hi, lo, 8, whence, 0);
		if (ret < 0) return toWasi(ret);
		var got = s32[2] | 0;
		setU32(out, got >>> 0);
		setU32(out + 4, got < 0 ? 0xffffffff : 0);
		return ESUCCESS;
	};

	wasi.fd_fdstat_get = function (fd, out) {
		heap8[out] = (fd < 3 && (fd !== 0 || stdinIsTty)) ? 2 : 4;
		heap8[out + 1] = 0;
		setU64(out + 8, 0xffffffffffffffff);
		setU64(out + 16, 0xffffffffffffffff);
		return ESUCCESS;
	};
	wasi.fd_fdstat_set_flags = function () { return ESUCCESS; };
	// nano preserves a file's timestamps when saving in place.  The
	// kernel can do futimes, but there is no sync trap for it yet and
	// dropping the timestamps is harmless: the file is written either
	// way, and `ls -l` just shows the save time.
	wasi.fd_filestat_set_times = function () { return ESUCCESS; };

	// One preopened directory, fd 3 = "/".  wasi-libc resolves every
	// path against a preopen, so without this open() fails before it
	// ever reaches path_open.
	var PREOPEN = 3;

	wasi.fd_prestat_get = function (fd, out) {
		if (fd !== PREOPEN) return EBADF;
		heap8[out] = 0;            // preopentype: dir
		setU32(out + 4, 1);        // name length: "/"
		return ESUCCESS;
	};
	wasi.fd_prestat_dir_name = function (fd, path, len) {
		if (fd !== PREOPEN) return EBADF;
		heap8[path] = 0x2f;
		return ESUCCESS;
	};

	function statToWasi(fd, out) {
		var ret = syscallSync(197, fd, DATA, 0, 0, 0, 0);   // fstat64
		if (ret < 0) return toWasi(ret);
		var mode = s8[DATA + 24] | (s8[DATA + 25] << 8) | (s8[DATA + 26] << 16) | (s8[DATA + 27] << 24);
		var sizeLo = s8[DATA + 48] | (s8[DATA + 49] << 8) | (s8[DATA + 50] << 16) | (s8[DATA + 51] << 24);
		setU32(out, 0); setU32(out + 4, 0);
		setU32(out + 8, 0); setU32(out + 12, 0);
		heap8[out + 16] = (fd < 3 && (fd !== 0 || stdinIsTty)) ? 2
			: ((mode & 0o170000) === 0o040000 ? 3 : 4);
		setU32(out + 24, 1);
		setU32(out + 32, sizeLo); setU32(out + 36, 0);
		return ESUCCESS;
	}

	wasi.fd_filestat_get = statToWasi;

	wasi.path_filestat_get = function (dirfd, flags, pathPtr, pathLen, out) {
		// lookupflags bit 0 is "follow symlinks": lstat(2) passes 0
		var follow = (flags & 1) !== 0;
		var ret = tryPath(pathPtr, function (at) {
			return syscallSync(follow ? 195 : 196, at, DATA + 512, 0, 0, 0, 0);  // stat64 / lstat64
		});
		if (ret < 0) return toWasi(ret);
		var m = DATA + 512;
		// struct stat64: st_mode lives at 24 (st_nlink is 16) -- reading
		// 16 made every directory look like a regular file, and nano
		// refuses to open anything whose parent "is not a directory"
		var mode = s8[m + 24] | (s8[m + 25] << 8) | (s8[m + 26] << 16) | (s8[m + 27] << 24);
		var size = s8[m + 48] | (s8[m + 49] << 8) | (s8[m + 50] << 16) | (s8[m + 51] << 24);
		setU32(out, 0); setU32(out + 4, 0);
		setU32(out + 8, 0); setU32(out + 12, 0);
		var kind = mode & 0o170000;
		heap8[out + 16] = kind === 0o040000 ? 3 : kind === 0o120000 ? 7 : 4;
		setU32(out + 24, 1);
		setU32(out + 32, size); setU32(out + 36, 0);
		return ESUCCESS;
	};

	wasi.path_open = function (dirfd, dirflags, pathPtr, pathLen, oflags,
		rightsBase, rightsInherit, fdflags, outFd) {
		// WASI has no access mode in oflags; wasi-libc carries it in
		// the rights, which this build passes empty.  Fall back to the
		// only sound inference: an open that creates, truncates or
		// appends is a write.
		var rb = (typeof rightsBase === 'bigint')
			? Number(rightsBase & 0xffffffffn)
			: (rightsBase | 0);
		var read = (rb & 2) !== 0;      // RIGHTS_FD_READ
		var write = (rb & 64) !== 0;    // RIGHTS_FD_WRITE
		var flags = write ? (read ? 2 : 1) : 0;
		if (oflags & 1) flags |= 64;
		if (oflags & 2) flags |= 65536;
		if (oflags & 4) flags |= 128;
		if (oflags & 8) flags |= 512;
		if (fdflags & 1) flags |= 1024;
		// wasi-libc asks for FD_WRITE only when O_CREAT is set, so the
		// access mode is not in the rights (it cannot know whether the
		// file it is creating should be readable).  Assume read/write:
		// a program that creates a file and reads it back is common
		// (fopen(path, "r+") on a missing file), while a write-only fd
		// can still be written to.
		if ((flags & 3) === 0 && (flags & (64 | 512 | 1024)))
			flags |= 2;
		var ret = tryPath(pathPtr, function (at) {
			return syscallSync(5, at, flags, 0o666, 0, 0, 0);
		});
		if (ret < 0) return toWasi(ret);
		setU32(outFd, ret);
		return ESUCCESS;
	};

	// WASI dirent: d_next(u64) d_ino(u64) d_namlen(u32) d_type(u8) = 24
	// bytes, name immediately after.  libc advances by 24 + d_namlen (the
	// name is not NUL terminated inside the buffer), so the entries are
	// packed that way; the whole getdents(2) result is kept and served
	// across calls because libc asks again with a cookie.
	var DIRENT = 24;
	var DT_MAP = { 4: 3, 8: 4, 10: 7, 2: 2, 6: 1, 12: 6, 1: 0 };
	var dirState = {};

	wasi.fd_readdir = function (fd, bufPtr, bufLen, cookie, out) {
		var st = dirState[fd];
		if (!st || cookie === 0)
			st = dirState[fd] = { buf: null, off: 0 };

		var written = 0;
		while (true) {
			if (!st.buf || st.off + 19 > st.buf.length) {
				var n = syscallSync(220, fd, DATA + 1024, 8192, 0, 0, 0);
				if (n < 0) return toWasi(n);
				if (n === 0) break;
				var copy = new Uint8Array(n);
				for (var i = 0; i < n; i++)
					copy[i] = s8[DATA + 1024 + i];
				st.buf = copy;
				st.off = 0;
			}
			var b = st.buf, off = st.off;
			var reclen = b[off + 16] | (b[off + 17] << 8);
			var type = b[off + 18];
			var ino = (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0;
			var nameLen = 0;
			while (off + 19 + nameLen < b.length && b[off + 19 + nameLen] !== 0)
				nameLen++;
			var need = DIRENT + nameLen;
			if (written + need > bufLen)
				break;
			var p = bufPtr + written;
			setU32(p, (off + 1) >>> 0);
			setU32(p + 4, 0);
			setU32(p + 8, ino || (off + 1));
			setU32(p + 12, 0);
			setU32(p + 16, nameLen);
			heap8[p + 20] = DT_MAP[type] || 0;
			heap8[p + 21] = 0; heap8[p + 22] = 0; heap8[p + 23] = 0;
			for (var k = 0; k < nameLen; k++)
				heap8[p + DIRENT + k] = b[off + 19 + k];
			written += need;
			st.off = off + reclen;
		}
		setU32(out, written);
		return ESUCCESS;
	};

	wasi.path_unlink_file = function (dirfd, ptr, len) {
		return toWasi(tryPath(ptr, function (at) {
			return syscallSync(10, at, 0, 0, 0, 0, 0);
		}));
	};
	wasi.path_create_directory = function (dirfd, ptr, len) {
		return toWasi(tryPath(ptr, function (at) {
			return syscallSync(39, at, 0o777, 0, 0, 0, 0);
		}));
	};
	wasi.path_remove_directory = function (dirfd, ptr, len) {
		return toWasi(tryPath(ptr, function (at) {
			return syscallSync(40, at, 0, 0, 0, 0, 0);
		}));
	};

	wasi.fd_sync = function (fd) { return ESUCCESS; };

	wasi.path_rename = function (oldFd, oldPtr, oldLen, newFd, newPtr, newLen) {
		var a = stageResolved(oldPtr, DATA, DATA + 1024);
		var b = stageResolved(newPtr, DATA + 2048, DATA + 3072);
		var ret = syscallSync(38, a.first, b.first, 0, 0, 0, 0);
		if (ret === ENOENT && a.second >= 0 && b.second >= 0)
			ret = syscallSync(38, a.second, b.second, 0, 0, 0, 0);
		return toWasi(ret);
	};

	wasi.path_readlink = function (dirfd, pathPtr, bufPtr, bufLen, outPtr) {
		var room = STAGE - DATA - 2048;
		if (bufLen > room) bufLen = room;
		var ret = tryPath(pathPtr, function (at) {
			return syscallSync(89, at, DATA + 2048, bufLen, 0, 0, 0);
		});
		if (ret < 0) return toWasi(ret);
		for (var i = 0; i < ret; i++) heap8[bufPtr + i] = s8[DATA + 2048 + i];
		setU32(outPtr, ret);
		return ESUCCESS;
	};

	// WASI path_symlink(old_path, old_path_len, fd, new_path, new_path_len).
	// The target is stored verbatim (a dangling link is a valid link), so
	// it is staged away from the area tryPath() uses.
	wasi.path_symlink = function (oldPtr, oldLen, dirfd, newPtr, newLen) {
		var target = wasiString(oldPtr, oldLen);
		if (target.length > 1000) target = target.slice(0, 1000);
		var TX = DATA + 4096;
		for (var i = 0; i < target.length; i++) s8[TX + i] = target.charCodeAt(i);
		s8[TX + target.length] = 0;
		var ret = tryPath(newPtr, function (at) {
			return syscallSync(88, TX, at, 0, 0, 0, 0);
		});
		return toWasi(ret);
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

	// WASI clock ids: 0 realtime, 1 monotonic, 2/3 process/thread cputime.
	// Date.now() only has millisecond resolution, which makes a program
	// that times its own work (sysbench, time(1), any profiler) see
	// 1 ms steps; monotonic uses performance.now() when the page has it.
	wasi.clock_time_get = function (id, precision, out) {
		var ms;
		if (id === 1 && typeof performance !== 'undefined' && performance.now)
			ms = performance.now();
		else
			ms = Date.now();
		setU64(out, Math.floor(ms * 1e6));
		return ESUCCESS;
	};

	wasi.clock_res_get = function (id, out) {
		var nanos = (id === 1 && typeof performance !== 'undefined' && performance.now)
			? 1000 : 1000000;
		setU64(out, nanos);
		return ESUCCESS;
	};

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

	// poll_oneoff -- stdin readiness plus a clock timeout.
	//
	// The old stub answered "no events, immediately" for everything,
	// which quietly broke every program that polls: ncurses waits
	// ESCDELAY after a lone ESC to see whether an arrow key's "[A" is
	// following, got "nothing will ever arrive", and turned every arrow
	// key into the letters A/B/C/D.
	//
	// Subscriptions this understands: clock (relative or absolute) and
	// fd read/write.  Readiness for stdin comes from FIONREAD on the
	// kernel's tty; everything else is treated as ready, which is true
	// for files and for the always-writable stdout.
	function stdinHasInput() {
		var r = syscallSync(54, 0, 0x541b, DATA, 4, 0, 0);   // FIONREAD
		if (r < 0) return true;
		return (s32[DATA >> 2] | 0) > 0;
	}

	function writeEvent(out, userdata, type, nbytes) {
		setU64(out, userdata);
		heap8[out + 8] = 0; heap8[out + 9] = 0;      // error
		heap8[out + 10] = type;
		heap8[out + 11] = 0;
		setU64(out + 16, nbytes || 0);
		heap8[out + 24] = 0; heap8[out + 25] = 0;
	}

	wasi.poll_oneoff = function (inPtr, outPtr, nsubs, nevents) {
		// A poll with nothing to watch is a pure sleep request with no
		// deadline (select(0, NULL, NULL, NULL, NULL)); answer instead of
		// blocking forever, or the caller never runs again.
		if (!nsubs) {
			setU32(nevents, 0);
			return ESUCCESS;
		}
		var subs = [];
		var waitMs = null;
		var now = Date.now();

		for (var i = 0; i < nsubs; i++) {
			var base = inPtr + i * 48;
			var userdataLo = u32(base);
			var userdataHi = u32(base + 4);
			var userdata = { lo: userdataLo >>> 0, hi: userdataHi >>> 0 };
			var type = heap8[base + 8];
			// WASI lays a subscription out as userdata(8), tag(1 at 8),
			// then the variant payload aligned to 8 -- so fd is at 16
			// and the clock timeout at 24.
			subs.push({ type: type, userdata: userdata, fd: u32(base + 16) });
			if (type === 0) {
				// clock: timeout is u64 nanoseconds, flags bit0 = absolute
				var lo = u32(base + 24) >>> 0;
				var hi = u32(base + 28) >>> 0;
				var ns = hi * 4294967296 + lo;
				var absolute = (heap8[base + 40] & 1) !== 0;
				var ms = ns / 1e6;
				var delta = absolute ? (ms - now) : ms;
				if (delta < 0) delta = 0;
				if (waitMs === null || delta < waitMs) waitMs = delta;
			}
		}

		var start = Date.now();
		for (;;) {
			var ready = [];
			for (var j = 0; j < subs.length; j++) {
				var s = subs[j];
				if (s.type === 1) {              // fd_read
					if (s.fd === 0 ? stdinHasInput() : true)
						ready.push(s);
				} else if (s.type === 2) {       // fd_write: always ready
					ready.push(s);
				}
			}
			if (ready.length) {
				var n = 0;
				for (var k = 0; k < ready.length; k++) {
					var e = outPtr + k * 32;
					writeEvent(e, ready[k].userdata, ready[k].type, 0);
					// userdata is 64-bit; writeEvent wrote the low half
					setU32(e, ready[k].userdata.lo);
					setU32(e + 4, ready[k].userdata.hi);
					n++;
				}
				setU32(nevents, n);
				return ESUCCESS;
			}
			if (waitMs !== null && Date.now() - start >= waitMs) {
				// the clock fired: report it, zero errors
				var m = 0;
				for (var q = 0; q < subs.length; q++) {
					if (subs[q].type !== 0) continue;
					var ev = outPtr + m * 32;
					writeEvent(ev, subs[q].userdata, 0, 0);
					setU32(ev, subs[q].userdata.lo);
					setU32(ev + 4, subs[q].userdata.hi);
					m++;
				}
				setU32(nevents, m);
				return ESUCCESS;
			}
			// sleep 2 ms without spinning; Atomics.wait never returns
			// "not equal" here, the value is never changed
			var slice = 2;
			if (waitMs !== null && waitMs - (Date.now() - start) < 2)
				slice = 1;
			Atomics.wait(s32, 2, 0, slice);
		}
	};

	// ------------------------------------------------------------ start
	// The module owns its memory (wasi-sdk exports it), so the views are
	// created after instantiation and refreshed whenever it grows.
	var instance = null;
	var memBuf = null;

	function refresh() {
		if (!instance) return;
		var b = instance.exports.memory.buffer;
		if (b !== memBuf) {
			memBuf = b;
			heap8 = new Uint8Array(b);
		}
	}

	// every WASI call starts with a (cheap) view refresh
	Object.keys(wasi).forEach(function (k) {
		var fn = wasi[k];
		wasi[k] = function () {
			refresh();
			return fn.apply(null, arguments);
		};
	});

	function start() {
		var bin = Uint8Array.from(atob(__WASM_B64__), function (c) { return c.charCodeAt(0); });
		var mod = new WebAssembly.Module(bin);
		instance = new WebAssembly.Instance(mod, {
			env: {
				abort: function () { syscallSync(252, 134, 0, 0, 0, 0, 0); },
				// DSIX extension: WASI has no ioctl, so raw mode is a trap.
				// 7 = keep icanon+echo+isig, 0 = raw.
				dsix_tty_raw: function (on) {
					syscallSync(900, 0, on ? 0 : 7, 0, 0, 0, 0);
				},
				// wasi-libc has no cwd; the kernel does
				dsix_getcwd: function (ptr, size) {
					refresh();
					var n = syscallSync(183, DATA, 512, 0, 0, 0, 0);
					if (global.__MP_DEBUG) console.log('[host] getcwd -> ' + n + ' ' + JSON.stringify(String.fromCharCode.apply(null, s8.subarray(DATA, DATA + Math.max(0, n)))));
					if (n < 0) return n;
					if (n >= size) return -34; /* ERANGE */
					for (var i = 0; i < n; i++) heap8[ptr + i] = s8[DATA + i];
					heap8[ptr + n] = 0;
					return 0;
				},
				// DSIX extension: a pending ^C.  MicroPython polls this
				// from its VM loop, because a wasm module cannot take
				// a real signal.
				dsix_interrupt: function () {
					return syscallSync(901, 0, 0, 0, 0, 0, 0);
				},
				dsix_chdir: function (ptr) {
					refresh();
					cwdCache = null;
					return syscallSync(12, stagePath(ptr), 0, 0, 0, 0, 0);
				},
				// DSIX extension: struct winsize (like ioctl TIOCGWINSZ).
				// WASI has no ioctl, and a curses program cannot lay out
				// a screen without knowing the size.  The kernel can only
				// see the staging buffer, so it answers there and we copy
				// the 8 bytes into the program's own memory.
				dsix_winsize: function (fd, ptr) {
					refresh();
					var r = syscallSync(902, fd, DATA, 0, 0, 0, 0);
					if (r < 0) return r;
					for (var i = 0; i < 8; i++) heap8[ptr + i] = s8[DATA + i];
					return 0;
				},
				// DSIX extension: read/write the terminal's lflag word
				// (ICANON/ECHO/ISIG).  op 0 = read into the caller's
				// memory, 1 = write from it.  Same staging dance.
				dsix_termios: function (fd, op, ptr) {
					refresh();
					if (op === 0) {
						var r = syscallSync(903, fd, 0, DATA, 0, 0, 0);
						if (r < 0) return r;
						for (var i = 0; i < 4; i++) heap8[ptr + i] = s8[DATA + i];
						return 0;
					}
					for (var j = 0; j < 4; j++) s8[DATA + j] = heap8[ptr + j];
					return syscallSync(903, fd, 1, DATA, 0, 0, 0);
				},
			},
			wasi_snapshot_preview1: wasi,
		});
		memory = instance.exports.memory;
		refresh();
		// TCGETS on fd 0: the kernel answers only for a real terminal
		stdinIsTty = syscallSync(54, 0, 0x5401, DATA, 60, 0, 0) === 0;
		// fd 3 is our preopened directory in WASI's numbering, but the
		// kernel hands out 3 to the first open().  Park a /dev/null there
		// so real files start at 4 and the two never collide.
		var nullPath = '/dev/null';
		for (var i = 0; i < nullPath.length; i++) s8[DATA + i] = nullPath.charCodeAt(i);
		s8[DATA + nullPath.length] = 0;
		syscallSync(5, DATA, 0, 0, 0, 0, 0);
		var e = instance.exports;
		var code = 0;
		try {
			if (typeof e._start === 'function')
				e._start();
			else if (typeof e._initialize === 'function')
				e._initialize();
			else
				code = 1;
		} catch (err) {
			if (typeof console !== 'undefined' && console.error)
				console.error('[wasm] trap: ' + (err && err.stack ? err.stack : err));
			throw err;
		}
		// wasi-libc's _start may return instead of calling proc_exit, so
		// the host ends the process itself; otherwise the shell waits
		// for a child that never exits.
		wasi.proc_exit(code);
	}

	signalHandlers['init'] = [function (data) {
		argv = (data.args[0] || ['a.out']).slice();
		env = data.args[1] || {};
		syscallAsync(function () { start(); }, 'personality', [0x80, sab, waitOff]);
	}];
})(typeof self !== 'undefined' ? self : globalThis);
