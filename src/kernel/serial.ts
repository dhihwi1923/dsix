// /dev/ttyS0 — the kernel's serial console.
//
// Reads come out of the KernelLog ring and block when it is caught up, so
// `cat /dev/ttyS0` follows the log the way it would on a real serial line.
// Writes are accepted and ignored: this is a log, not a terminal.

'use strict';

import { IFile } from './types';
import { KernelLog } from './klog';
import Stats from 'browserfs-browsix-tmp/dist/node/core/node_fs_stats';
import { FileType } from 'browserfs-browsix-tmp/dist/node/core/node_fs_stats';

declare var Buffer: any;

const encoder: any = (typeof TextEncoder !== 'undefined') ? new TextEncoder() : null;

function toBytes(text: string): Uint8Array {
	if (encoder)
		return encoder.encode(text);
	let out = new Uint8Array(text.length);
	for (let i = 0; i < text.length; i++)
		out[i] = text.charCodeAt(i) & 0xff;
	return out;
}

export class SerialFile implements IFile {
	private pos: number;
	private refCount: number = 1;

	constructor(private log: KernelLog, from: number = -1) {
		// by default a reader starts at the oldest retained byte, so the
		// first `cat /dev/ttyS0` shows the boot messages
		this.pos = (from >= 0) ? from : 0;
	}

	/**
	 * The kernel's pread fast path: synthetic files fill a plain
	 * Uint8Array themselves, because going through the bundled Buffer
	 * polyfill loses the bytes (its storage is not the ArrayBuffer we
	 * hand back to the process).
	 */
	fillBytes(abuf: Uint8Array): number {
		let got = this.log.read(this.pos, abuf.length);
		if (!got.data)
			return 0;
		let bytes = toBytes(got.data);
		let n = Math.min(bytes.length, abuf.length);
		abuf.set(bytes.subarray(0, n), 0);
		this.pos = got.next;
		return n;
	}

	read(buf: any, pos: number, cb: (err: any, len?: number) => void): void {
		// `pos` here is a file offset (-1 for a plain read), not an
		// offset into buf
		cb(null, this.fillBytes(buf));
	}

	write(buf: any, pos: number, cb: (err: any, len?: number) => void): void {
		// a real serial port would send these bytes somewhere; ours only
		// exists to be read
		cb(null, buf.length);
	}

	stat(cb: (err: any, stats: any) => void): void {
		cb(null, new Stats(FileType.FILE, 0, 0o620));
	}

	readdir(cb: (err: any, files: string[]) => void): void {
		setTimeout(cb, 0, 'not a directory');
	}

	llseek(offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void {
		const SEEK_SET = 0, SEEK_CUR = 1, SEEK_END = 2;
		let off = (offhi === undefined || offhi === null) ? offlo : offhi * 0x100000000 + offlo;
		if (whence === SEEK_SET)
			this.pos = Math.max(0, off);
		else if (whence === SEEK_CUR)
			this.pos = Math.max(0, this.pos + off);
		else if (whence === SEEK_END)
			this.pos = Math.max(0, this.log.latest + off);
		cb(0, this.pos);
	}

	ref(): void { this.refCount++; }
	unref(): void { this.refCount--; }
}

/** Copy bytes into an emscripten/browserfs Buffer, which may have an offset. */
export function copyInto(buf: any, bytes: Uint8Array, pos: number): number {
	let n = Math.min(bytes.length, buf.length - pos);
	if (n <= 0)
		return 0;
	if (typeof buf.set === 'function') {
		buf.set(bytes.subarray(0, n), pos);
		return n;
	}
	for (let i = 0; i < n; i++)
		buf[pos + i] = bytes[i];
	return n;
}
