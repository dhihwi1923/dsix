// Kernel log ring — the thing behind /dev/ttyS0.
//
// Every kernel event (boot, fork, exit, signal, persistence) is appended
// here.  Writers never block; readers keep their own cursor, so `cat
// /dev/ttyS0` follows the log the way it would on a serial console while
// the front-end can show the same buffer in a tab without stealing bytes.
//
// The buffer holds the last `capacity` bytes; older bytes fall off the
// front.  Offsets are absolute (they never wrap back to zero), which is
// what makes per-reader cursors work.

'use strict';

const DEFAULT_CAPACITY = 64 * 1024;

export interface LogRead {
	data: string;
	next: number;
}

export class KernelLog {
	// ring of the last `capacity` bytes, `head` = index of the next write
	private buf: Uint8Array;
	private head: number = 0;
	// absolute offset of the oldest byte still in the ring
	private start: number = 0;
	// absolute offset of the next byte to be written
	private end: number = 0;
	// readers waiting for more output
	private waiters: Array<() => void> = [];

	constructor(private capacity: number = DEFAULT_CAPACITY) {
		this.buf = new Uint8Array(capacity);
	}

	get latest(): number {
		return this.end;
	}

	/** Bytes currently retained (never more than capacity). */
	get size(): number {
		return this.end - this.start;
	}

	write(text: string): void {
		if (!text)
			return;
		// node's Buffer is available in the browser build, but a plain
		// TextEncoder is enough and has no runtime quirks
		let bytes: Uint8Array;
		try {
			bytes = new TextEncoder().encode(text);
		} catch (e) {
			bytes = new Uint8Array(text.length);
			for (let i = 0; i < text.length; i++)
				bytes[i] = text.charCodeAt(i) & 0xff;
		}
		for (let i = 0; i < bytes.length; i++) {
			this.buf[this.head] = bytes[i];
			this.head = (this.head + 1) % this.capacity;
		}
		this.end += bytes.length;
		if (this.end - this.start > this.capacity)
			this.start = this.end - this.capacity;
		this.wake();
	}

	/** One line, prefixed with the uptime in whole seconds. */
	line(text: string): void {
		this.write('[' + this.uptimeString() + '] ' + text + '\n');
	}

	private bootMs: number = 0;

	setBootTime(ms: number): void {
		this.bootMs = ms;
	}

	private uptimeString(): string {
		let secs = Math.max(0, (nowMs() - this.bootMs) / 1000);
		return secs.toFixed(3).padStart(8, ' ');
	}

	/**
	 * Bytes from `offset` up to `max` of them.  When the reader has
	 * fallen behind the window it is moved up to the oldest byte we
	 * still have.
	 */
	read(offset: number, max: number = this.capacity): LogRead {
		let from = Math.max(offset, this.start);
		let to = Math.min(this.end, from + max);
		if (to <= from)
			return { data: '', next: Math.max(offset, this.start) };
		let out = new Uint8Array(to - from);
		let idx = (this.head - (this.end - from) + this.capacity * 2) % this.capacity;
		for (let i = 0; i < out.length; i++) {
			out[i] = this.buf[idx];
			idx = (idx + 1) % this.capacity;
		}
		let data: string;
		try {
			data = new TextDecoder().decode(out);
		} catch (e) {
			data = '';
			for (let i = 0; i < out.length; i++)
				data += String.fromCharCode(out[i]);
		}
		return { data: data, next: to };
	}

	/** Call `cb` when something is written (used by blocking reads). */
	wait(cb: () => void): void {
		this.waiters.push(cb);
	}

	private wake(): void {
		if (!this.waiters.length)
			return;
		let ws = this.waiters;
		this.waiters = [];
		for (let i = 0; i < ws.length; i++) {
			try { ws[i](); } catch (e) { }
		}
	}
}

function nowMs(): number {
	return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}
