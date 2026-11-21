// /proc process-inspection files.
//
// A worker cannot see the kernel's process table, so `ps` and `kill`
// need a window into it.  Two read-mostly files do the job:
//
//   /proc/ps     pid ppid state args...
//   /proc/kill   write "<pid> <signal>" to deliver a signal
//
// Same rationale as /proc/tty: the process runtime has no usable
// syscall surface for this yet, and a file is a fine ABI for a shell
// utility.

'use strict';

import { IFile } from './types';

export const PROC_INFO_PATHS = ['/proc/ps', '/proc/kill'];

export function isProcInfoPath(path: string): boolean {
	return PROC_INFO_PATHS.indexOf(path) >= 0;
}

export class ProcPsFile implements IFile {
	private content: string = null;
	private served: number = 0;
	private producer: () => string;

	constructor(producer: () => string) {
		this.producer = producer;
	}

	byteLength(): number {
		return 4096;
	}

	private text(): string {
		if (this.content === null)
			this.content = this.producer();
		return this.content;
	}

	fillBytes(buf: Uint8Array): number {
		let raw = asciiBytes(this.text());
		let n = Math.min(raw.length - this.served, buf.length);
		if (n <= 0)
			return 0;
		for (let i = 0; i < n; i++)
			buf[i] = raw[this.served + i];
		this.served += n;
		return n;
	}

	read(buf: any, pos: number, cb: (err: any, len?: number) => void): void {
		// the kernel routes reads through fillBytes()
		cb(undefined, 0);
	}

	write(buf: any, pos: number, cb: (err: any, len?: number) => void): void {
		cb(-13 /* EACCES */);
	}

	stat(cb: (err: any, stats: any) => void): void { cb(undefined, null); }
	llseek(offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void { cb(0, 0); }
	readdir(cb: (err: any, files: string[]) => void): void { cb(-20 /* ENOTDIR */, []); }
	ref(): void { }
	unref(): void { }
}

export class ProcKillFile implements IFile {
	private apply: (text: string) => boolean;

	constructor(apply: (text: string) => boolean) {
		this.apply = apply;
	}

	putBytes(data: Uint8Array): boolean {
		let text = '';
		for (let i = 0; i < data.length; i++) {
			if (data[i] === 0)
				break;
			text += String.fromCharCode(data[i]);
		}
		return this.apply(text.trim());
	}

	fillBytes(buf: Uint8Array): number {
		return 0; // write-only
	}

	read(buf: any, pos: number, cb: (err: any, len?: number) => void): void {
		cb(undefined, 0);
	}

	write(buf: any, pos: number, cb: (err: any, len?: number) => void): void {
		cb(undefined, 0);
	}

	stat(cb: (err: any, stats: any) => void): void { cb(undefined, null); }
	llseek(offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void { cb(0, 0); }
	readdir(cb: (err: any, files: string[]) => void): void { cb(-20 /* ENOTDIR */, []); }
	ref(): void { }
	unref(): void { }
}

function asciiBytes(s: string): number[] {
	let out: number[] = [];
	for (let i = 0; i < s.length; i++)
		out.push(s.charCodeAt(i) & 0xff);
	return out;
}
