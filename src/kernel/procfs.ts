// A tiny, writable control surface for the terminal.
//
// Real POSIX programs change terminal modes with ioctl(2).  The
// prebuilt dash and the bundled browser-node runtime both stub that
// path out (browser-node's tty_wrap is an empty class), so until the
// process runtime is rebuilt we expose the same state as plain files:
//
//   cat /proc/tty/echo        -> 1
//   echo 0 > /proc/tty/echo   -> turn echo off
//   echo 0 > /proc/tty/icanon -> raw-ish mode (no line buffering)
//   cat /proc/tty/size        -> "24 80"
//   cat /proc/tty/pgrp        -> foreground process group
//
// It is an interim ABI, documented as such: the semantics are real,
// the interface is not the ioctl one.

'use strict';

import { IFile } from './types';
import { Tty } from './tty';


declare var Buffer: any;

export const PROC_TTY_FIELDS = ['echo', 'icanon', 'isig', 'size', 'pgrp', 'eof', 'reset'];

export class ProcTtyFile implements IFile {
	tty: Tty;
	field: string;
	// read cursor: the content is served once, then EOF
	private served: number = 0;
	private content: string = null;

	constructor(tty: Tty, field: string) {
		this.tty = tty;
		this.field = field;
	}

	/**
	 * Fill a plain Uint8Array with the value; used by the kernel's
	 * pread fast path (see Syscalls.pread).
	 */
	fillBytes(buf: Uint8Array): number {
		if (this.content === null)
			this.content = this.getValue() + '\n';
		let raw = asciiBytes(this.content);
		let n = Math.min(raw.length - this.served, buf.length);
		if (n <= 0)
			return 0;
		for (let i = 0; i < n; i++)
			buf[i] = raw[this.served + i];
		this.served += n;
		return n;
	}

	/** Apply a write delivered as plain bytes (see Syscalls.pwrite). */
	putBytes(data: Uint8Array): boolean {
		let text = '';
		for (let i = 0; i < data.length; i++) {
			if (data[i] === 0)
				break;
			text += String.fromCharCode(data[i]);
		}
		return this.setValue(text.trim());
	}

	read(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		if (this.content === null)
			this.content = this.getValue() + '\n';
		// build the bytes explicitly: the bundled Buffer does not
		// accept (string, encoding), and the shared buffer helpers are
		// not safe to use from the kernel bundle (they returned zeros)
		let raw = asciiBytes(this.content);
		let n = Math.min(raw.length - this.served, buf.length);
		if (n <= 0) {
			cb(undefined, 0); // EOF, like a real read(2)
			return;
		}
		let view = byteView(buf);
		for (let i = 0; i < n; i++)
			view[i] = raw[this.served + i];
		this.served += n;
		cb(undefined, n);
	}

	write(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		let text = '';
		try {
			text = buf.toString('utf8').trim();
		} catch (e) {
			for (let i = 0; i < buf.length; i++)
				text += String.fromCharCode(buf[i]);
			text = text.trim();
		}
		let ok = this.setValue(text);
		if (!ok) {
			cb(-22 /* EINVAL */);
			return;
		}
		cb(undefined, buf.length);
	}

	private getValue(): string {
		let t = this.tty;
		switch (this.field) {
			case 'echo':   return t.echo ? '1' : '0';
			case 'icanon': return t.icanon ? '1' : '0';
			case 'isig':   return t.isig ? '1' : '0';
			case 'size':   return t.rows + ' ' + t.cols;
			case 'pgrp':   return '' + t.pgrp;
			case 'eof':    return this.tty.hasPendingEof() ? '1' : '0';
			case 'reset':  return '';   // write-only trigger
		}
		return '';
	}

	private setValue(text: string): boolean {
		let t = this.tty;
		let on = (text === '1' || text === 'on' || text === 'true' || text === '');
		switch (this.field) {
			// go through setModes, not the fields: leaving raw mode is
			// the moment the tty has to forget the full-screen
			// program's idea of the screen (see Tty.setModes)
			case 'echo':   t.setModes(t.icanon, on, t.isig); return true;
			case 'icanon': t.setModes(on, t.echo, t.isig); return true;
			case 'isig':   t.setModes(t.icanon, t.echo, on); return true;
			case 'reset':  t.resetTerminal(); return true;
			// size/pgrp/eof are read-only
		}
		return false;
	}

	/**
	 * Report a generous size: a stream that trusts a small size can
	 * decide the file is already finished, so we advertise a buffer
	 * worth and let read(2) return 0 at the real end.
	 */
	byteLength(): number {
		return 4096;
	}

	stat(cb: (err: any, stats: any) => void): void {
		// see writeProcStat(): the kernel special-cases this class
		// rather than marshaling a BrowserFS Stats object
		cb(undefined, null);
	}

	llseek(offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void {
		cb(0, 0);
	}

	readdir(cb: (err: any, files: string[]) => void): void {
		cb(-20 /* ENOTDIR */, []);
	}

	ref(): void { }
	unref(): void { }
}

export function isProcTtyPath(path: string): boolean {
	return path.indexOf('/proc/tty/') === 0
		&& PROC_TTY_FIELDS.indexOf(path.slice('/proc/tty/'.length)) >= 0;
}

/**
 * Write a minimal struct stat for a synthetic file.
 *
 * We do this by hand rather than through node-binary-marshal because
 * the binder needs a BrowserFS Stats instance, and pulling that class
 * into this bundle gets us a broken CommonJS default import.
 *
 * Layout (x86-64 Linux, 144 bytes):
 *   dev(8) ino(8) nlink(8) mode(4) uid(4) gid(4) pad(4) rdev(8)
 *   size(8) blksize(8) blocks(8) atime(16) mtime(16) ctime(16) unused(24)
 */
export function writeProcStat(buf: Uint8Array, size: number = 0): void {
	let view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	for (let i = 0; i < buf.length; i++)
		view.setUint8(i, 0);
	view.setUint32(0, 0, true);        // dev (low half is plenty)
	view.setBigUint64 ? view.setBigUint64(8, 1n, true) : view.setUint32(8, 1, true);   // ino
	view.setBigUint64 ? view.setBigUint64(16, 1n, true) : view.setUint32(16, 1, true); // nlink
	view.setUint32(24, 0o100644, true); // mode: regular file, rw-r--r--
	view.setUint32(28, 0, true);        // uid
	view.setUint32(32, 0, true);        // gid
	view.setUint32(36, 0, true);        // pad
	view.setUint32(40, 0, true);        // rdev
	view.setUint32(48, size, true);     // size (low 32 bits is enough)
	view.setUint32(56, 4096, true);     // blksize
	view.setUint32(64, 0, true);        // blocks
}

/** The control files only ever hold ASCII (numbers, "on"/"off", "R C"). */
function asciiBytes(s: string): number[] {
	let out: number[] = [];
	for (let i = 0; i < s.length; i++)
		out.push(s.charCodeAt(i) & 0xff);
	return out;
}

/**
 * A plain Uint8Array over the same memory as the Buffer the kernel
 * handed us.  Buffer's own indexing cannot be trusted for buffers
 * created around an ArrayBuffer (it writes somewhere else).
 */
function byteView(buf: any): Uint8Array {
	if (buf && buf.buffer && typeof buf.buffer.byteLength === 'number') {
		let off = buf.byteOffset || 0;
		return new Uint8Array(buf.buffer, off, Math.min(buf.length, buf.buffer.byteLength - off));
	}
	return buf;
}
