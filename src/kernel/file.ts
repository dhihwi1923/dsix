// Copyright 2016 The Browsix Authors. All rights reserved.
// Use of this source code is governed by the ISC
// license that can be found in the LICENSE file.

'use strict';

import { SyscallContext, IKernel, IFile } from './types';
import { Marshal, fs } from 'node-binary-marshal';
import { EFAULT } from './constants';
import Stats from 'browserfs-browsix-tmp/dist/node/core/node_fs_stats';
import { FileType } from 'browserfs-browsix-tmp/dist/node/core/node_fs_stats';

const SEEK_SET = 0;
const SEEK_CUR = 1;
const SEEK_END = 2;

const S_IFREG = 0x8000;


// originally from node.js 4.3
function assertPath(path: any): void {
	if (typeof path !== 'string') {
		throw new TypeError('Path must be a string. Received ' + path);
	}
}

// originally from node.js 4.3
// resolves . and .. elements in a path array with directory names there
// must be no slashes or device names (c:\) in the array
// (so also no leading and trailing slashes - it does not distinguish
// relative and absolute paths)
function normalizeArray(parts: string[], allowAboveRoot: boolean): string[] {
	let res: string[] = [];
	for (let i = 0; i < parts.length; i++) {
		let p = parts[i];

		// ignore empty parts
		if (!p || p === '.')
			continue;

		if (p === '..') {
			if (res.length && res[res.length - 1] !== '..') {
				res.pop();
			} else if (allowAboveRoot) {
				res.push('..');
			}
		} else {
			res.push(p);
		}
	}

	return res;
}

// originally from node.js 4.3
// path.resolve([from ...], to)
// posix version
export function resolve(...args: string[]): string {
	let resolvedPath = '';
	let resolvedAbsolute = false;

	for (let i = args.length - 1; i >= -1 && !resolvedAbsolute; i--) {
		let path = (i >= 0) ? args[i] : '/';

		assertPath(path);

		// Skip empty entries
		if (path === '')
			continue;

		resolvedPath = path + '/' + resolvedPath;
		resolvedAbsolute = path[0] === '/';
	}

	// At this point the path should be resolved to a full
	// absolute path, but handle relative paths to be safe (might
	// happen when process.cwd() fails)

	// Normalize the path
	resolvedPath = normalizeArray(resolvedPath.split('/'), !resolvedAbsolute).join('/');

	return ((resolvedAbsolute ? '/' : '') + resolvedPath) || '.';
}

export class RegularFile implements IFile {
	kernel:   IKernel;
	fd:       number;
	pos:      number;

	refCount: number;

	// files opened with O_APPEND always write at the current end of
	// file, regardless of the position passed to write(2)
	append:   boolean;

	// the path this handle was opened through, canonicalised by the
	// kernel.  fstat(2)/fchmod(2) need it: the metadata table (permission
	// bits, owner, symlink target) is keyed by path, not by inode.
	path:     string;

	constructor(kernel: IKernel, fd: number) {
		this.kernel = kernel;
		this.fd = fd;
		this.refCount = 1;
		this.pos = 0;
		this.append = false;
		this.path = null;
	}

	read(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		if (pos < 0)
			pos = this.pos;

		this.kernel.fs.read(this.fd, buf, 0, buf.length, pos, (err: any, len?: number) => {
			if (!err && len)
				this.pos += len;
			cb(err, len);
		});
	}

	write(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		if (pos < 0)
			pos = this.pos;
		else if (this.append)
			pos = null; // BrowserFS appends when position is null

		this.kernel.fs.write(this.fd, buf, 0, buf.length, this.append ? null : pos, (err: any, len?: number) => {
			if (!err && len)
				this.pos += len;
			cb(err, len);
		});
	}

	stat(cb: (err: any, stats: any) => void): void {
		this.kernel.fs.fstat(this.fd, function(err: any, stats: any): void {
			if (!err && stats) {
				if (!stats.mode)
					stats.mode = 0o666;
				stats.mode |= S_IFREG;
			}
			cb(err, stats);
		});
	}

	readdir(cb: (err: any, files: string[]) => void): void {
		setTimeout(cb, 0, 'cant readdir on normal file');
	}

	llseek(offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void {
		if (whence === SEEK_CUR) {
			this.pos += offlo;
		} else if (whence === SEEK_SET) {
			this.pos = offlo;
		} else if (whence === SEEK_END) {
			this.kernel.fs.fstat(this.fd, (err: any, stats?: any) => {
				if (err || !stats)
					return cb(err, -1);
				this.pos = stats.size + offlo;
				cb(0, this.pos);
			});
			return;
		}
		cb(0, this.pos);
	}

	ref(): void {
		this.refCount++;
	}

	unref(): void {
		this.refCount--;
		// FIXME: verify this is what we want.
		if (!this.refCount) {
			this.kernel.fs.close(this.fd);
			this.fd = undefined;
		}
	}
}

export class DirFile implements IFile {
	kernel:   IKernel;
	path:     string;
	off:      number;

	refCount: number;

	// an optional lister lets the syscall layer inject its own readdir
	// (it knows about the synthetic /proc and /dev trees)
	lister: ((path: string, cb: (err: any, files: string[]) => void) => void) | null;

	constructor(kernel: IKernel, path: string,
	            lister?: (path: string, cb: (err: any, files: string[]) => void) => void) {
		this.kernel = kernel;
		this.path = path;
		this.off = 0;
		this.refCount = 1;
		this.lister = lister || null;
	}

	read(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		setTimeout(cb, 0, 'cant read from a dir -- use readdir');
	}

	write(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		setTimeout(cb, 0, 'cant write to a dir');
	}

	stat(cb: (err: any, stats: any) => void): void {
		this.kernel.fs.stat(this.path, cb);
	}

	readdir(cb: (err: any, files: string[]) => void): void {
		if (this.lister)
			return this.lister(this.path, cb);
		this.kernel.fs.readdir(this.path, cb);
	}

	llseek(offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void {
		console.log('TODO: dir.llseek');
		cb(0, 0);
	}

	getdents(buf: Uint8Array, cb: (err: number) => void): void {
		this.readdir((derr: any, files: string[]) => {
			if (derr) {
				console.log('readdir: ' + derr);
				cb(-EFAULT);
				return;
			}
			files = files.filter((s: string) => s !== '.deletedFiles.log');
			files.sort();
			files = files.slice(this.off);

			// Fill in the real type and inode: programs (and the wasm
			// dirent bridge) rely on d_type, and UNKNOWN everywhere makes
			// `find -type d` and friends useless.
			const fsAny: any = fs;
			// symlinks are not inodes in the backing store, so their type
			// has to come from the kernel's metadata table
			const meta: any = (<any>this.kernel).fsmeta;
			let dents = files.map((n) => {
				let type = fsAny.DT ? fsAny.DT.UNKNOWN : 0;
				let ino = -1;
				const child = (this.path === '/' ? '' : this.path) + '/' + n;
				if (meta && typeof meta.isLink === 'function' && meta.isLink(child)) {
					type = 10;                       // DT_LNK
					let st: any = null;
					try { st = this.kernel.fs.lstatSync(child); } catch (e) { /* no inode */ }
					ino = (st && st.ino) || -1;
					return new fs.Dirent(ino, type, n);
				}
				try {
					const st = this.kernel.fs.statSync(child);
					ino = st.ino || -1;
					type = st.isDirectory() ? 4 : st.isFile() ? 8 :
						st.isSymbolicLink && st.isSymbolicLink() ? 10 : 0;
				} catch (e) { /* keep UNKNOWN */ }
				return new fs.Dirent(ino, type, n);
			});
			let view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
			let voff = 0;

			for (let i = 0; i < dents.length; i++) {
				let dent = dents[i];
				if (voff + dent.reclen > buf.byteLength)
					break;
				let [len, err] = Marshal(view, voff, dent, fs.DirentDef);
				if (err) {
					console.log('dirent marshal failed: ' + err);
					cb(-EFAULT);
					return;
				}
				voff += len;
				this.off++;
			}

			cb(voff);
		});
	}

	ref(): void {
		this.refCount++;
	}

	unref(): void {
		this.refCount--;
		if (!this.refCount) {
			this.path = undefined;
		}
	}
}

/**
 * /dev/random and /dev/urandom: reads return fresh bytes from the
 * platform CSPRNG.  Nothing here blocks (there is no entropy pool to
 * wait on), so both names behave the same.
 */
export class RandomFile implements IFile {
	fd: number;
	pos: number = 0;
	refCount: number = 1;

	read(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		let n = buf.length || 0;
		let bytes = new Uint8Array(n);
		let g: any = typeof globalThis !== 'undefined' ? globalThis : {};
		let c = g.crypto || g.msCrypto;
		if (c && c.getRandomValues) {
			for (let i = 0; i < n; i += 65536)
				c.getRandomValues(bytes.subarray(i, Math.min(n, i + 65536)));
		}
		// The bundled Buffer is a Uint8Array in practice, but its
		// indexed writes have been unreliable in this system; going
		// through write(..., 'binary') is the one path the shim itself
		// implements, so use it first.
		let s = '';
		for (let i = 0; i < n; i++)
			s += String.fromCharCode(bytes[i]);
		let ok = false;
		try {
			ok = (buf.write(s, 0, n, 'binary') === n);
		} catch (e) { ok = false; }
		if (!ok) {
			for (let i = 0; i < n; i++) {
				try { buf[i] = bytes[i]; } catch (e) { }
			}
		}
		cb(null, n);
	}

	write(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		cb(null, buf.length || 0);
	}

	stat(cb: (err: any, stats: any) => void): void {
		cb(null, new Stats(FileType.FILE, 0, 0o020666));
	}

	readdir(cb: (err: any, files: string[]) => void): void {
		setTimeout(cb, 0, -20 /* ENOTDIR */, []);
	}

	llseek(offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void {
		cb(0, 0);
	}

	ref(): void { this.refCount++; }
	unref(): void { this.refCount--; }
}

export class NullFile implements IFile {
	fd:       number;
	pos:      number;

	refCount: number;

	constructor() {
		this.refCount = 1;
		this.pos = 0;
	}

	read(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		cb(null, 0);
	}

	write(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		cb(null, buf.length);
	}

	stat(cb: (err: any, stats: any) => void): void {
		cb(null, new Stats(FileType.FILE, 0, 0x309));
	}

	readdir(cb: (err: any, files: string[]) => void): void {
		setTimeout(cb, 0, 'cant readdir on /dev/null');
	}

	llseek(offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void {
		this.pos = 0;
		cb(0, this.pos);
	}

	ref(): void {
		this.refCount++;
	}

	unref(): void {
		this.refCount--;
		// FIXME: verify this is what we want.
		if (!this.refCount) {
			this.fd = undefined;
		}
	}
}
