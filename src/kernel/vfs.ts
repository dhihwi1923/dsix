// Synthetic directories and device nodes.
//
// /dev and /proc are provided by the kernel, not by the read-only XHR
// filesystem, so `ls /dev` used to show an empty directory even though
// /dev/null and /dev/tty work.  This module makes them visible: the
// directory listings and struct stat come from here, the actual I/O
// still goes through the Tty/Proc/Null device classes.

'use strict';

import { IFile } from './types';

declare var Buffer: any;

/** Entries the kernel owns.  Directories map to their children. */
export const SYNTHETIC_TREE: {[path: string]: string[]} = {
	'/dev': ['null', 'zero', 'random', 'urandom', 'tty', 'console', 'tty0', 'tty1', 'tty2', 'tty3', 'tty4',
		'tty5', 'tty6', 'tty7', 'tty8', 'ttyS0', 'stdin', 'stdout', 'stderr'],
	'/proc': ['tty', 'ps', 'kill'],
	'/proc/tty': ['echo', 'icanon', 'isig', 'size', 'pgrp', 'eof'],
};

// character device numbers as Linux defines them (major, minor)
const DEVICE_NUMBERS: {[path: string]: number[]} = {
	'/dev/null':    [1, 3],
	'/dev/zero':    [1, 5],
	'/dev/random':  [1, 8],
	'/dev/urandom': [1, 9],
	'/dev/tty':     [5, 0],
	'/dev/console': [5, 1],
	'/dev/tty0':    [4, 0],
	'/dev/tty1':    [4, 1],
	'/dev/tty2':    [4, 2],
	'/dev/tty3':    [4, 3],
	'/dev/tty4':    [4, 4],
	'/dev/tty5':    [4, 5],
	'/dev/tty6':    [4, 6],
	'/dev/tty7':    [4, 7],
	'/dev/tty8':    [4, 8],
	'/dev/ttyS0':   [4, 64],
	'/dev/stdin':   [0, 0],
	'/dev/stdout':  [0, 1],
	'/dev/stderr':  [0, 2],
};

/** Entries of a kernel-owned directory. */
export function virtualDirNames(path: string): string[] {
	return (SYNTHETIC_TREE[path] || []).slice();
}

export function isSyntheticDir(path: string): boolean {
	return Object.prototype.hasOwnProperty.call(SYNTHETIC_TREE, path);
}

export function isDevicePath(path: string): boolean {
	return Object.prototype.hasOwnProperty.call(DEVICE_NUMBERS, path);
}

/** The device numbers, or null for a regular directory. */
export function deviceNumbers(path: string): number[] {
	return DEVICE_NUMBERS[path] || null;
}

/** A directory whose entries the kernel supplies. */
export class VirtualDirFile implements IFile {
	private path: string;
	private names: string[];

	constructor(path: string) {
		this.path = path;
		this.names = SYNTHETIC_TREE[path] || [];
	}

	readdir(cb: (err: any, files: string[]) => void): void {
		// a fresh copy: callers like to splice the result
		cb(undefined, this.names.slice());
	}

	read(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		cb(-21 /* EISDIR */);
	}

	write(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		cb(-21 /* EISDIR */);
	}

	stat(cb: (err: any, stats: any) => void): void {
		cb(undefined, null); // the kernel writes a synthetic struct stat
	}

	llseek(offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void {
		cb(0, 0);
	}

	ref(): void { }
	unref(): void { }
}

/**
 * Write a minimal struct stat (x86-64 layout, 144 bytes).
 *
 *   dev(8) ino(8) nlink(8) mode(4) uid(4) gid(4) pad(4) rdev(8)
 *   size(8) blksize(8) blocks(8) atime(16) mtime(16) ctime(16) unused(24)
 */
export function writeStat(buf: Uint8Array, opts: {
	mode?: number, size?: number, rdev?: number,
	uid?: number, gid?: number, nlink?: number, mtime?: number,
} = {}): void {
	let mode = (opts.mode === undefined) ? 0o100644 : opts.mode;
	let size = opts.size || 0;
	let rdev = opts.rdev || 0;
	let uid = opts.uid || 0;
	let gid = opts.gid || 0;
	let nlink = opts.nlink || ((mode & 0o040000) ? 2 : 1);

	let view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	for (let i = 0; i < buf.length; i++)
		view.setUint8(i, 0);
	view.setUint32(0, 0, true);                         // dev
	view.setUint32(8, 1, true);                         // ino
	view.setUint32(16, nlink, true);
	view.setUint32(24, mode, true);
	view.setUint32(28, uid, true);
	view.setUint32(32, gid, true);
	// rdev is 8 bytes at offset 40; the encoded dev_t is in the low 4
	view.setUint32(40, rdev, true);
	view.setUint32(48, size, true);
	view.setUint32(56, 4096, true);                     // blksize
	view.setUint32(64, Math.ceil(size / 512), true);    // blocks

	// atime / mtime / ctime: seconds in the first half of each timespec
	let nowSec = Math.floor(Date.now() / 1000);
	let mtimeSec = opts.mtime ? Math.floor(opts.mtime / 1000) : nowSec;
	view.setUint32(72, nowSec, true);
	view.setUint32(88, mtimeSec, true);
	view.setUint32(104, nowSec, true);
}

/** Linux dev_t encoding for (major, minor). */
export function makeRdev(major: number, minor: number): number {
	return ((major & 0xfff) << 8) | (minor & 0xff) | ((minor & ~0xff) << 12);
}
