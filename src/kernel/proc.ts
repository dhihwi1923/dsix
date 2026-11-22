// A small but honest /proc.
//
// The kernel already owned /proc as a directory with three hand-rolled
// entries (/proc/tty, /proc/ps, /proc/kill).  This module turns it into
// something a real program can query: /proc/version, cpuinfo, meminfo,
// uptime, loadavg, stat, the per-process directory /proc/<pid>, and the
// /proc/self alias for the caller.
//
// Content is generated when the file is opened (a snapshot, like procfs
// in practice) and served through the kernel's fillBytes() fast path.

'use strict';

import { IFile } from './types';

/** What the kernel has to hand over for us to answer queries. */
export interface ProcEnv {
	tasks: {[pid: number]: any};
	tty: any;
	bootTime: number;
	release: string;
	releaseTime: string;
	nextPid: number;
	stateName(state: number): string;
}

export interface ProcFileInfo {
	/** Directory entries, or null for a regular file. */
	names: string[] | null;
	/** File content, already generated at lookup time. */
	content?: string;
	/** Exposed as a symlink (cwd, exe). */
	symlink?: boolean;
}

const STATIC = ['version', 'cpuinfo', 'meminfo', 'uptime', 'loadavg', 'stat', 'self'];
const PID_FILES = ['cmdline', 'comm', 'status', 'stat', 'cwd', 'exe'];

function basename(path: string): string {
	if (!path)
		return '?';
	const i = path.lastIndexOf('/');
	return i < 0 ? path : path.slice(i + 1);
}

function num(v: any): number {
	return typeof v === 'number' && isFinite(v) ? v : 0;
}

/** Task state as the letter procfs uses. */
function stateLetter(state: number): string {
	switch (state) {
	case 0: return 'R';   // starting
	case 1: return 'R';   // running
	case 2: return 'S';   // waiting for input / syscall
	case 3: return 'Z';   // zombie
	case 4: return 'T';   // stopped
	default: return '?';
	}
}

function uptimeSec(env: ProcEnv): number {
	if (typeof performance !== 'undefined' && performance.now)
		return (performance.now() - env.bootTime) / 1000;
	return 0;
}

function livePids(env: ProcEnv): number[] {
	return Object.keys(env.tasks).map(Number).sort((a, b) => a - b);
}

function memInfo(): string {
	const mem: any = typeof performance !== 'undefined' ? (performance as any).memory : null;
	let total = 128 * 1024 * 1024, used = 0;
	if (mem && mem.jsHeapSizeLimit) {
		total = mem.jsHeapSizeLimit;
		used = mem.usedJSHeapSize || 0;
	}
	const free = Math.max(0, total - used);
	const kb = (n: number): number => Math.round(n / 1024);
	return [
		'MemTotal:       ' + kb(total) + ' kB',
		'MemFree:        ' + kb(free) + ' kB',
		'MemAvailable:   ' + kb(free) + ' kB',
		'Buffers:               0 kB',
		'Cached:                0 kB',
		'SwapTotal:             0 kB',
		'SwapFree:              0 kB',
		'',
	].join('\n');
}

function cpuInfo(): string {
	const n = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 1;
	const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || 'unknown';
	const out: string[] = [];
	for (let i = 0; i < Math.min(n, 8); i++) {
		out.push('processor\t: ' + i);
		out.push('vendor_id\t: Browsix');
		out.push('cpu family\t: 6');
		out.push('model\t\t: 1');
		out.push('model name\t: Browsix Virtual CPU (wasm32)');
		out.push('stepping\t: 0');
		out.push('cpu MHz\t\t: 1000.000');
		out.push('cache size\t: 0 KB');
		out.push('physical id\t: 0');
		out.push('siblings\t: ' + Math.min(n, 8));
		out.push('core id\t\t: ' + i);
		out.push('cpu cores\t: ' + Math.min(n, 8));
		out.push('flags\t\t: wasm js posix');
		out.push('');
	}
	out.push('browsix user_agent\t: ' + ua);
	return out.join('\n') + '\n';
}

function versionLine(env: ProcEnv): string {
	return 'Browsix version ' + env.release + ' (build@' + env.releaseTime +
		') wasm/js Browsix-Reborn\n';
}

function upLine(env: ProcEnv): string {
	const up = uptimeSec(env);
	return up.toFixed(2) + ' ' + up.toFixed(2) + '\n';
}

function loadLine(env: ProcEnv): string {
	const pids = livePids(env);
	const total = pids.length || 1;
	const running = pids.filter((p) => {
		const st = env.tasks[p] && env.tasks[p].state;
		return st === 0 || st === 1;
	}).length;
	const last = pids.length ? pids[pids.length - 1] : env.nextPid;
	return '0.00 0.00 0.00 ' + running + '/' + total + ' ' + last + '\n';
}

function statLine(env: ProcEnv): string {
	const up = uptimeSec(env);
	const jiffies = Math.round(up * 100);
	return [
		'cpu  ' + jiffies + ' 0 ' + Math.round(jiffies / 2) + ' ' + Math.round(jiffies / 2) + ' 0 0 0 0 0 0',
		'intr 0',
		'ctxt 0',
		'btime ' + Math.round((Date.now() - up * 1000) / 1000),
		'processes ' + env.nextPid,
		'procs_running ' + (livePids(env).length || 1),
		'procs_blocked 0',
		'',
	].join('\n');
}

function pidInfo(env: ProcEnv, pid: number): ProcFileInfo | null {
	const t = env.tasks[pid];
	if (!t)
		return null;
	return { names: PID_FILES.slice() };
}

function pidFile(env: ProcEnv, pid: number, file: string): ProcFileInfo | null {
	const t = env.tasks[pid];
	if (!t)
		return null;
	const argv: string[] = t.args && t.args.length ? t.args : [t.exePath || '?'];
	const comm = basename(t.exePath || argv[0]);

	switch (file) {
	case 'cmdline': {
		// NUL separated, with a trailing NUL — what `tr '\0' ' '` expects
		let s = '';
		for (const a of argv)
			s += a + '\0';
		return { names: null, content: s };
	}
	case 'comm':
		return { names: null, content: comm + '\n' };
	case 'status': {
		const ppid = t.parent ? t.parent.pid : 0;
		const uid = num(t.uid);
		const gid = num(t.gid);
		return {
			names: null,
			content: [
				'Name:\t' + comm,
				'State:\t' + stateLetter(t.state) + ' (' + env.stateName(t.state) + ')',
				'Pid:\t' + pid,
				'PPid:\t' + ppid,
				'Pgrp:\t' + num(t.pgid),
				'Uid:\t' + uid + '\t' + uid + '\t' + uid + '\t' + uid,
				'Gid:\t' + gid + '\t' + gid + '\t' + gid + '\t' + gid,
				'Threads:\t1',
				'VmSize:\t    0 kB',
				'VmRSS:\t    0 kB',
				'',
			].join('\n'),
		};
	}
	case 'stat': {
		// the first fields of Linux's /proc/<pid>/stat, then zero padding
		const ppid = t.parent ? t.parent.pid : 0;
		const fields: string[] = [
			String(pid), '(' + comm + ')', stateLetter(t.state),
			String(ppid), String(num(t.pgid)), '0', '0', '0', '0',
			'0', '0', '0', '0', '0', '0', '0', '0', '20', '0', '1', '0',
			String(Math.round(uptimeSec(env) * 100)), '0', '0',
		];
		while (fields.length < 52)
			fields.push('0');
		return { names: null, content: fields.join(' ') + '\n' };
	}
	case 'cwd':
		return { names: null, content: (t.cwd || '/') + '\n', symlink: true };
	case 'exe':
		return { names: null, content: (t.exePath || '') + '\n', symlink: true };
	default:
		return null;
	}
}

/**
 * Resolve a path under /proc.  Returns null for anything this module does
 * not own (notably /proc/tty, /proc/ps, /proc/kill and the /proc directory
 * itself, which the older code still handles).
 */
export function procLookup(env: ProcEnv, path: string, task: any): ProcFileInfo | null {
	if (path !== '/proc' && path.indexOf('/proc/') !== 0)
		return null;
	const rest = path === '/proc' ? '' : path.slice('/proc/'.length);
	if (rest === '')
		return null;                    // the generic synthetic dir
	if (rest === 'ps' || rest === 'kill' || rest === 'tty' || rest.indexOf('tty/') === 0)
		return null;                    // owned by procinfo.ts / procfs.ts

	const parts = rest.split('/');

	// static files
	if (parts.length === 1) {
		switch (parts[0]) {
		case 'version': return { names: null, content: versionLine(env) };
		case 'cpuinfo': return { names: null, content: cpuInfo() };
		case 'meminfo': return { names: null, content: memInfo() };
		case 'uptime': return { names: null, content: upLine(env) };
		case 'loadavg': return { names: null, content: loadLine(env) };
		case 'stat': return { names: null, content: statLine(env) };
		case 'self': return pidInfo(env, task ? task.pid : 0);
		}
	}

	// /proc/self/... -> /proc/<caller>/...
	let pidText = parts[0];
	if (pidText === 'self')
		pidText = String(task ? task.pid : 0);
	const pid = Number(pidText);
	if (!isFinite(pid) || String(pid) !== pidText)
		return null;

	if (parts.length === 1)
		return pidInfo(env, pid);
	if (parts.length === 2)
		return pidFile(env, pid, parts[1]);
	return null;
}

/** A read-only file whose bytes are generated once, at open time. */
export class ProcFile implements IFile {
	private bytes: Uint8Array;
	private served: number = 0;

	constructor(content: string) {
		const s = content || '';
		const out = new Uint8Array(s.length);
		for (let i = 0; i < s.length; i++)
			out[i] = s.charCodeAt(i) & 0xff;
		this.bytes = out;
	}

	byteLength(): number {
		return this.bytes.length;
	}

	fillBytes(buf: Uint8Array): number {
		const n = Math.min(this.bytes.length - this.served, buf.length);
		if (n <= 0)
			return 0;
		for (let i = 0; i < n; i++)
			buf[i] = this.bytes[this.served + i];
		this.served += n;
		return n;
	}

	read(buf: any, pos: number, cb: (err: any, len?: number) => void): void {
		cb(undefined, 0);    // the kernel routes reads through fillBytes()
	}

	write(buf: any, pos: number, cb: (err: any, len?: number) => void): void {
		cb(-13 /* EACCES */);
	}

	stat(cb: (err: any, stats: any) => void): void {
		cb(undefined, null);  // the kernel writes a synthetic struct stat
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

/** A directory whose entries are computed per lookup (pids come and go). */
export class ProcDirFile implements IFile {
	private names: string[];

	constructor(names: string[]) {
		this.names = names.slice();
	}

	byteLength(): number {
		return 0;
	}

	fillBytes(buf: Uint8Array): number {
		return 0;
	}

	read(buf: any, pos: number, cb: (err: any, len?: number) => void): void {
		cb(-21 /* EISDIR */);
	}

	write(buf: any, pos: number, cb: (err: any, len?: number) => void): void {
		cb(-21 /* EISDIR */);
	}

	stat(cb: (err: any, stats: any) => void): void {
		cb(undefined, null);
	}

	llseek(offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void {
		cb(0, 0);
	}

	readdir(cb: (err: any, files: string[]) => void): void {
		cb(undefined, this.names.slice());
	}

	ref(): void { }
	unref(): void { }
}

/** Entries shown in /proc itself. */
export function procRootNames(env: ProcEnv): string[] {
	return STATIC.concat(livePids(env).map(String), ['ps', 'kill', 'tty']);
}
