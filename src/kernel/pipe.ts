// Copyright 2016 The Browsix Authors. All rights reserved.
// Use of this source code is governed by the ISC
// license that can be found in the LICENSE file.

'use strict';

import { EINVAL, ESPIPE, EPIPE } from './constants';
import { SyscallContext, IFile, OutputCallback, RWCallback } from './types';

declare var Buffer: any;

const CUTOFF = 8192;

export class Pipe {
	bufs: Buffer[] = [];
	refcount: number = 1; // maybe more accurately a reader count
	readWaiter: Function = undefined;
	// A pipe can have several writes in flight (node pipelines them);
	// queue their completions instead of keeping a single slot.
	writeWaiters: Function[] = [];
	closed: boolean = false;

	write(s: string): void {
		let b = new Buffer(s);
		this.writeBuffer(b, (err: number, len?: number) => {});
	}

	get bufferLength(): number {
		let len = 0;

		for (let i = 0; i < this.bufs.length; i++)
			len += this.bufs[i].length;

		return len;
	}

	writeBuffer(b: Buffer, cb: RWCallback): void {
		this.bufs.push(b);
		this.releaseReader();

		if (this.bufferLength <= CUTOFF) {
			cb(0, b.length);
		} else {
			this.writeWaiters.push(() => {
				cb(0, b.length);
			});
		}
	}

	read(buf: Buffer, off: number, len: number, pos: number, cb: RWCallback): void {
		if (off !== 0) {
			console.log('ERROR: Pipe.read w/ non-zero offset');
		}

		if (this.bufs.length || this.closed) {
			let n = this.copy(buf, len, pos);
			this.releaseWriter();
			return cb(undefined, n);
		}

		// at this point, we're waiting on more data or an EOF.
		this.readWaiter = () => {
			let n = this.copy(buf, len, pos);
			this.releaseWriter();
			cb(undefined, n);
		};
	}

	readSync(): Buffer {
		let len = this.bufferLength;
		let buf = new Buffer(len);
		this.copy(buf, len, 0);
		return buf;
	}

	ref(): void {
		this.refcount++;
	}

	unref(): void {
		this.refcount--;
		// if we have a non-zero refcount, or noone is waiting on reads
		if (this.refcount)
			return;

		this.closed = true;
		if (this.readWaiter) {
			let waiter = this.readWaiter;
			this.readWaiter = undefined;
			waiter();
		}
		// wake writers blocked on a full buffer: with the pipe closed
		// their next write returns -EPIPE instead of hanging forever
		this.releaseWriter();
	}

	private copy(dst: Buffer, len: number, pos: number): number {
		let result = 0;
		// ensure pos is a number
		pos = pos ? pos : 0;

		while (this.bufs.length > 0 && len > 0) {
			let src = this.bufs[0];

			let n = src.copy(dst, pos);
			pos += n;
			result += n;
			len -= n;

			if (src.length === n)
				this.bufs.shift();
			else
				this.bufs[0] = src.slice(n);
		}

		return result;
	}

	// if any writers are blocked (because the buffer was at
	// capacity) unblock them -- space may have been freed for more
	// than one of them
	private releaseWriter(): void {
		while (this.bufferLength <= CUTOFF && this.writeWaiters.length > 0) {
			let waiter = this.writeWaiters.shift();
			waiter();
		}
	}

	private releaseReader(): void {
		if (this.readWaiter) {
			let waiter = this.readWaiter;
			this.readWaiter = undefined;
			waiter();
		}
	}
}

export function isPipe(f: IFile): f is PipeFile {
	return f instanceof PipeFile;
}

export class PipeFile implements IFile {
	pipe:          Pipe;
	writeListener: OutputCallback;

	constructor(pipe?: Pipe) {
		if (!pipe)
			pipe = new Pipe();
		this.pipe = pipe;
	}

	addEventListener(evName: string, cb: OutputCallback): void {
		if (evName !== 'write') {
			console.log('eventListener only available on PipeFile for write');
			return;
		}

		this.writeListener = cb;
	}

	read(buf: Buffer, pos: number, cb: RWCallback): void {
		if (pos !== -1)
			return cb(-ESPIPE);
		this.pipe.read(buf, 0, buf.length, 0, cb);
	}

	write(buf: Buffer, pos: number, cb: RWCallback): void {
		if (pos !== -1)
			return cb(-ESPIPE);
		// nobody is reading any more: behave like a broken pipe so
		// that writers (yes, cat | head, ...) stop instead of
		// spinning forever
		if (this.pipe.closed)
			return cb(-EPIPE);
		this.pipe.writeBuffer(buf, cb);

		if (this.writeListener)
			this.writeListener(-1, buf.toString('utf-8'));
	}

	stat(cb: (err: any, stats: any) => void): void {
		throw new Error('TODO: PipeFile.stat not implemented');
	}

	llseek(offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void {
		cb(-ESPIPE, undefined);
	}

	readdir(cb: (err: any, files: string[]) => void): void {
		setTimeout(cb, 0, 'cant readdir on normal file');
	}

	readSync(): Buffer {
		return this.pipe.readSync();
	}

	ref(): void {
		this.pipe.ref();
	}

	unref(): void {
		this.pipe.unref();
	}
}
