// Copyright 2026. TTY device for Browsix.
//
// A character device that bridges a Unix process's fd 0/1/2 to a
// browser terminal (xterm.js).  It implements the same IFile
// interface as PipeFile, but:
//
//   - read() blocks (queues the callback) until a full line is
//     available when in canonical mode, so the shell can do a
//     blocking read(2) like it would on a real tty
//   - write() pushes bytes out to the attached terminal sink
//   - input() is called by the UI when the user types
//   - ioctl() answers TCGETS / TCSETS / TIOCGWINSZ so isatty(0)
//     returns true and programs can query the window size
//
// The `Tty` class holds the shared state (input queue, line
// discipline, window size); `TtyFile` is a per-fd view onto it.

'use strict';

import { IFile } from './types';
import { LineEditor } from './lineedit';

declare var Buffer: any;

// ioctl(2) request numbers we care about (x86-64 Linux + emscripten)
export const TCGETS = 0x5401;       // 21505
export const TCSETS = 0x5402;       // 21506
export const TCSETSW = 0x5403;      // 21507
export const TCSETSF = 0x5404;      // 21508
export const TIOCGPGRP = 0x540f;    // 21519
export const TIOCSPGRP = 0x5410;    // 21520
export const TIOCGWINSZ = 0x5413;   // 21523
export const TIOCSWINSZ = 0x5414;   // 21524
export const FIONREAD = 0x541b;     // 21531

// struct winsize is 4 int16s: rows, cols, xpixel, ypixel
export const WINSIZE_BYTES = 8;
// struct termios (x86-64) is 60 bytes: 4 flag words + line + 32 cc
export const TERMIOS_BYTES = 60;

const CTRL_C = 0x03;
const CTRL_D = 0x04;
const CTRL_Z = 0x1a;
const CTRL_BACKSLASH = 0x1c;
const BACKSPACE = 0x7f;
const BACKSPACE_ALT = 0x08;
const CR = 0x0d;
const LF = 0x0a;

declare var globalThis: any;

function dbgOn(): boolean {
	return !!(typeof globalThis !== 'undefined' && globalThis.__TTY_DEBUG);
}

function dbg(msg: string): void {
	if (dbgOn())
		console.log('[tty] ' + msg);
}

/**
 * Drop terminal escape sequences and control characters.
 *
 * The editor needs the *visible* text of the current line to redraw the
 * prompt behind the cursor, and it measures that text to place the
 * cursor.  A full-screen program (nano, vi) writes kilobytes of cursor
 * addressing with no newline in between; keeping those bytes made the
 * "prompt" a 4 KB blob of escapes, so the next paint redrew them and
 * dropped the cursor on the wrong row.  Strip them at the source.
 */
export function stripEscapes(s: string): string {
	let out = '';
	for (let i = 0; i < s.length; i++) {
		let c = s.charCodeAt(i);
		if (c === 0x1b) {
			let n = s.charCodeAt(i + 1);
			if (n === 0x5b) {                  // CSI: ESC [ ... final
				let j = i + 2;
				while (j < s.length) {
					let d = s.charCodeAt(j);
					if (d >= 0x40 && d <= 0x7e)
						break;
					j++;
				}
				i = j;
				continue;
			}
			if (n === 0x5d || n === 0x50) {    // OSC / DCS: to BEL or ST
				let j = i + 2;
				while (j < s.length) {
					if (s.charCodeAt(j) === 0x07)
						break;
					if (s.charCodeAt(j) === 0x1b && s.charCodeAt(j + 1) === 0x5c) {
						j++;
						break;
					}
					j++;
				}
				i = j;
				continue;
			}
			if (n === 0x28 || n === 0x29 || n === 0x23 || n === 0x25) {
				i += 2;                        // ESC ( B and friends
				continue;
			}
			i += 1;                            // ESC =, ESC >, ESC 7 ...
			continue;
		}
		if (c === 0x0a) {
			out += '\n';                       // line breaks delimit the prompt
			continue;
		}
		if (c < 0x20 || c === 0x7f)
			continue;                          // other control characters
		out += s[i];
	}
	return out;
}

function utf8Decode(data: Uint8Array): string {
	// TextDecoder is available in every browser we target; the manual
	// path is only a fallback (and it must not be latin1, or every
	// Chinese prompt turns into mojibake)
	try {
		if (typeof TextDecoder !== 'undefined')
			return new TextDecoder('utf-8').decode(data);
	} catch (e) { }
	let out = '';
	let i = 0;
	while (i < data.length) {
		let b = data[i++];
		let cp = b;
		if (b >= 0xf0 && i + 2 < data.length) {
			cp = ((b & 0x07) << 18) | ((data[i] & 0x3f) << 12) |
				((data[i + 1] & 0x3f) << 6) | (data[i + 2] & 0x3f);
			i += 3;
		} else if (b >= 0xe0 && i + 1 < data.length) {
			cp = ((b & 0x0f) << 12) | ((data[i] & 0x3f) << 6) | (data[i + 1] & 0x3f);
			i += 2;
		} else if (b >= 0xc0 && i < data.length) {
			cp = ((b & 0x1f) << 6) | (data[i] & 0x3f);
			i += 1;
		}
		out += String.fromCodePoint(cp);
	}
	return out;
}

export interface TtyOptions {
	rows?: number;
	cols?: number;
	// called with bytes the processes have written; the UI should
	// feed these to the terminal emulator
	onWrite?: (data: Uint8Array) => void;
	// called when the tty wants to signal a process (^C, ^\, ^Z)
	onSignal?: (sig: number) => void;
	// called when the user hits ^D at an empty line (EOF)
	onEof?: (data: Uint8Array) => void;
}

export class Tty {
	/** which virtual console this tty serves (set by the kernel) */
	consoleId: number = 0;
	rows: number;
	cols: number;

	// bytes waiting to be consumed by read(2)
	private queue: Buffer[] = [];
	private queuedBytes: number = 0;
	// Reads waiting for input.  There can be several: when a shell
	// starts a nested shell, the outer one is still blocked in read(2)
	// on the same terminal.  Only the *foreground* process group may
	// consume input, so waiters carry the pgid they belong to.
	private lastDeliveredPgid: number = -1;
	private lastDeliveredPid: number = -1;
	private readers: Array<{ buf: Buffer, off: number, len: number,
		pid: number, pgid: number, cb: (err: any, len?: number) => void }> = [];

	// line discipline state
	icanon: boolean = true;
	echo: boolean = true;
	isig: boolean = true;
	// did the program switch to the alternate screen (ncurses smcup)?
	// A program that is force-killed never gets to send rmcup, and the
	// shell would then paint its prompt onto a screen it cannot see.
	altScreen: boolean = false;
	private line: number[] = [];
	private eofSeen: boolean = false;

	opts: TtyOptions;

	// line editor, installed by the kernel for interactive input
	editor: LineEditor = null;

	// text since the last newline: the prompt the shell just printed
	lastLineText: string = '';
	private utf8Pending: Uint8Array = new Uint8Array(0);

	/**
	 * Foreground process group reported by TIOCGPGRP.  The dash build
	 * we ship hardcodes getpgrp() to 42 (emscripten's PROCINFO), so
	 * the terminal must report the same value or dash believes it is
	 * a background job and stops itself with SIGTTIN.
	 */
	pgrp: number = 42;

	/** pid of the process the terminal considers foreground */
	fgPid: number = 0;

	constructor(opts: TtyOptions = {}) {
		this.rows = opts.rows || 24;
		this.cols = opts.cols || 80;
		this.opts = opts;
	}

	/** Forget readers belonging to a process that no longer exists. */
	dropReadsFor(pgid: number): void {
		this.readers = this.readers.filter((r) => r.pgid !== pgid);
	}

	availableBytes(): number {
		return this.queuedBytes;
	}

	hasPendingEof(): boolean {
		return this.eofSeen;
	}

	/**
	 * Push an empty line into the input queue without echoing it.
	 *
	 * Used when ^C arrives while the shell itself is reading: a real
	 * shell aborts the line and redraws its prompt, which here means
	 * handing it a blank command line.
	 */
	submitEmptyLine(): void {
		this.line = [];
		this.queue.push(new Buffer([LF]));
		this.queuedBytes += 1;
		this.releaseReader();
	}

	setSink(opts: TtyOptions): void {
		if (opts.onWrite)
			this.opts.onWrite = opts.onWrite;
		if (opts.onSignal)
			this.opts.onSignal = opts.onSignal;
		if (opts.onEof)
			this.opts.onEof = opts.onEof;
		if (opts.rows)
			this.rows = opts.rows;
		if (opts.cols)
			this.cols = opts.cols;
	}

	resize(cols: number, rows: number): void {
		if (cols > 0)
			this.cols = cols;
		if (rows > 0)
			this.rows = rows;
	}

	// ---- output path: process -> terminal ----------------------

	/** Convenience for kernel-side messages (command not found, etc). */
	writeString(s: string): void {
		this.writeBytes(new Uint8Array(utf8ToBytes(s)));
	}

	/**
	 * Write for the line editor itself.  These bytes must not be
	 * mistaken for shell output: the "prompt" the editor redraws is
	 * whatever the process last printed, and the editor repaints to
	 * the same line over and over.
	 */
	writeEditor(s: string): void {
		if (!this.opts.onWrite)
			return;
		// The editor's newline still moves the cursor, so the "prompt"
		// (text since the last newline) has to be reset -- but the
		// editor's payload is not shell output and must not become part
		// of the prompt.  Without this, every empty line appended the
		// prompt again and the next repaint drew "# # # # ... ls".
		let nl = s.lastIndexOf('\n');
		if (nl >= 0)
			this.lastLineText = '';
		this.opts.onWrite(new Uint8Array(utf8ToBytes(s)));
	}

	writeBytes(data: Uint8Array): void {
		if (dbgOn()) dbg('tty: write ' + JSON.stringify(utf8Decode(data).slice(0, 80)));
		if (!this.opts.onWrite)
			return;
		this.scanScreenMode(data);

		// ONLCR: a real terminal driver turns "\n" into "\r\n" on
		// output.  Programs (and their libc) assume that, so without
		// this every line of output staircases across the screen.
		let out = data;
		let seenLf = false;
		for (let i = 0; i < data.length; i++) {
			if (data[i] === LF && (i === 0 || data[i-1] !== CR)) { seenLf = true; break; }
		}
		if (seenLf) {
			let buf: number[] = [];
			for (let i = 0; i < data.length; i++) {
				if (data[i] === LF && (i === 0 || data[i-1] !== CR))
					buf.push(CR);
				buf.push(data[i]);
			}
			out = new Uint8Array(buf);
		}

		this.trackScreenLine(out);

		// copy: the caller's buffer may be a view into a larger
		// ArrayBuffer that gets recycled
		this.opts.onWrite(new Uint8Array(out));
	}

	/**
	 * Remember what is on the current screen line, so the editor
	 * knows which prompt to redraw behind.  Only newline-delimited
	 * plain text matters here (escape sequences simply end up in the
	 * string and are ignored when rendering).
	 */
	private trackScreenLine(bytes: Uint8Array): void {
		let text = stripEscapes(decodeUtf8(bytes, this));
		let idx = text.lastIndexOf('\n');
		if (idx >= 0) {
			this.lastLineText = text.slice(idx + 1);
		} else {
			this.lastLineText += text;
			// keep memory bounded if something streams without newlines
			if (this.lastLineText.length > 4096)
				this.lastLineText = this.lastLineText.slice(-4096);
		}
	}

	// ---- input path: terminal -> process -----------------------

	/** True when keystrokes should go through the line editor. */
	editing(): boolean {
		return !!this.editor && this.icanon && this.echo;
	}

	/** Install (or remove) the interactive line editor. */
	setEditor(ed: LineEditor): void {
		this.editor = ed;
	}

	/** Drop anything the user typed but no one will read (a dying shell). */
	clearInput(): void {
		this.queue = [];
		this.queuedBytes = 0;
		this.line = [];
	}

	/**
	 * `reset(1)`: sane line discipline and no half-typed line.  A program
	 * can leave the terminal in raw/no-echo mode (or with a dangling
	 * line), and the only way back is a reset that does not depend on the
	 * terminal being usable.
	 */
	resetTerminal(): void {
		this.echo = true;
		this.icanon = true;
		this.isig = true;
		this.eofSeen = false;
		this.altScreen = false;
		this.lastLineText = '';   // the prompt the editor repaints behind
		this.clearInput();
		if (this.editor)
			this.editor.reset();
	}

	/**
	 * Set the line discipline.  This is what a real `tcsetattr` would
	 * do: icanon/echo/isig are the three bits programs actually fight
	 * over.  WASI has no ioctl, so wasm programs reach this through a
	 * small DSIX trap instead.
	 */
	setModes(icanon: boolean, echo: boolean, isig: boolean): void {
		this.isig = isig;
		if (this.icanon === icanon && this.echo === echo)
			return;
		// going raw with characters already typed ahead: the editor owns
		// them, and the new reader has to see them or the first key after
		// every command would vanish
		let pending = '';
		if (this.icanon && !icanon && this.editor)
			pending = this.editor.takeBuffer();
		this.icanon = icanon;
		this.echo = echo;
		if (pending.length) {
			let raw = utf8ToBytes(pending);
			this.queue.push(new Buffer(raw));
			this.queuedBytes += raw.length;
		}
		if (icanon && this.editor) {
			// Whatever the full-screen program left on the last line is
			// not a prompt: forget it, and make the editor start a fresh
			// paint instead of moving relative to where it used to be.
			this.lastLineText = '';
			this.editor.reset();
		}
		if (!icanon)
			this.releaseReader();
	}

	/** Watch the output stream for the alternate-screen switch. */
	private scanScreenMode(d: Uint8Array): void {
		for (let i = 0; i + 3 < d.length; i++) {
			if (d[i] !== 0x1b || d[i + 1] !== 0x5b || d[i + 2] !== 0x3f)
				continue;
			// ?1049h/l, ?1047h/l and the old ?47h/l
			let j = i + 3;
			let n = 0;
			while (j < d.length && d[j] >= 0x30 && d[j] <= 0x39) {
				n = n * 10 + (d[j] - 0x30);
				j++;
			}
			if (j === i + 3 || j >= d.length)
				continue;
			if (n !== 1049 && n !== 1047 && n !== 47)
				continue;
			if (d[j] === 0x68)        // 'h': enter
				this.altScreen = true;
			else if (d[j] === 0x6c)   // 'l': leave
				this.altScreen = false;
			i = j;
		}
	}

	/**
	 * A full-screen program died without cleaning up (^C, kill): put the
	 * terminal back into a state the shell can use -- both the line
	 * discipline and the screen.  Without this the prompt lands wherever
	 * the program left the cursor, in whatever colour it last set, on an
	 * alternate screen the shell does not own.
	 */
	abandonRaw(): void {
		this.setModes(true, true, true);
		let s = '';
		if (this.altScreen) {
			s += '\x1b[?1049l';
			this.altScreen = false;
		}
		s += '\x1b[0m\x1b[?25h\r\n';
		this.writeBytes(new Uint8Array(utf8ToBytes(s)));
	}

	/** The editor accepted a line: hand it to the reader. */
	submitEditedLine(line: string): void {
		let raw = utf8ToBytes(line);
		// an empty line is just "\n": a zero-length buffer would be
		// interpreted as EOF by the reader, which made a bare Enter
		// close the shell
		if (raw.length) {
			this.queue.push(new Buffer(raw));
			this.queuedBytes += raw.length;
		}
		// a newline terminates the line for the reader
		this.queue.push(new Buffer([LF]));
		this.queuedBytes += 1;
		this.releaseReader();
	}

	/** The editor saw ^D on an empty line. */
	submitEof(): void {
		this.eofSeen = true;
		this.releaseReader();
	}

	/** Feed raw bytes typed by the user. */
	input(data: string | Uint8Array): void {
		let bytes: number[];
		if (typeof data === 'string')
			bytes = utf8ToBytes(data);
		else
			bytes = Array.prototype.slice.call(data);

		dbg('input ' + bytes.length + ' byte(s) ' + JSON.stringify(bytes) +
			' icanon=' + this.icanon + ' echo=' + this.echo +
			' readers=' + this.readers.length + ' queued=' + this.queuedBytes);

		if (this.editing()) {
			// the editor works on characters, the tty on bytes
			this.editor.input(utf8Decode(new Uint8Array(bytes)));
			return;
		}

		// raw mode: hand the whole keystroke over as one buffer.  Pushing
		// it byte by byte made each chunk an invalid UTF-8 sequence on the
		// reader's side, so every Chinese character arrived as U+FFFD.
		if (!this.icanon) {
			let seg: number[] = [];
			let flush = (): void => {
				if (!seg.length) return;
				this.queue.push(new Buffer(seg));
				this.queuedBytes += seg.length;
				seg = [];
			};
			for (let i = 0; i < bytes.length; i++) {
				let b = bytes[i];
				if (this.isig && (b === CTRL_C || b === CTRL_Z || b === CTRL_BACKSLASH)) {
					flush();
					if (b === CTRL_C) {
						this.echoBytes('\r\n^C\r\n');
						if (this.opts.onSignal) this.opts.onSignal(2 /* SIGINT */);
					} else if (b === CTRL_Z) {
						this.echoBytes('^Z\r\n');
						if (this.opts.onSignal) this.opts.onSignal(20 /* SIGTSTP */);
					} else {
						this.echoBytes('^\\\r\n');
						if (this.opts.onSignal) this.opts.onSignal(3 /* SIGQUIT */);
					}
					continue;
				}
				seg.push(b);
			}
			flush();
			this.releaseReader();
			return;
		}

		for (let i = 0; i < bytes.length; i++)
			this.inputByte(bytes[i]);

		this.releaseReader();
	}

	/**
	 * Text that did not come from a keystroke: the Chinese input box or a
	 * paste.  Cooked mode takes the whole string in one go (the editor
	 * repaints once); raw mode gets exactly the bytes, and ^C inside the
	 * text is a character rather than a signal -- pasting "\x03" should
	 * not kill the program that asked for a line.
	 */
	paste(text: string): void {
		if (!text)
			return;

		if (this.editing()) {
			// a newline in the text ends a command, so the shell sees the
			// same thing it would have seen had the user typed it
			const parts = text.split(/\r\n|\r|\n/);
			for (let i = 0; i < parts.length; i++) {
				if (i)
					this.editor.input('\r');
				if (parts[i])
					this.editor.insertText(parts[i]);
			}
			return;
		}

		const bytes = utf8ToBytes(text);
		if (this.icanon) {
			// canonical but no editor (echo off, e.g. a password
			// prompt): keep the line discipline, it is what makes
			// read(2) return on the newline
			for (let i = 0; i < bytes.length; i++)
				this.inputByte(bytes[i]);
			return;
		}
		this.queue.push(new Buffer(bytes));
		this.queuedBytes += bytes.length;
		this.releaseReader();
	}

	private inputByte(b: number): void {
		// signal-generating characters are handled immediately
		if (this.isig) {
			if (b === CTRL_C) {
				this.line = [];
				this.echoBytes('\r\n^C\r\n');
				if (this.opts.onSignal) this.opts.onSignal(2 /* SIGINT */);
				return;
			}
			if (b === CTRL_Z) {
				this.echoBytes('^Z\r\n');
				if (this.opts.onSignal) this.opts.onSignal(20 /* SIGTSTP */);
				return;
			}
			if (b === CTRL_BACKSLASH) {
				this.echoBytes('^\\\r\n');
				if (this.opts.onSignal) this.opts.onSignal(3 /* SIGQUIT */);
				return;
			}
		}

		// raw mode: every byte goes to the reader as it arrives.  In
		// particular the line buffer must not be used here -- accumulating
		// a line and then committing it again on newline delivered every
		// keystroke twice (vi/ed read ":q" and then received ':q\n').

		if (b === CR || b === LF) {
			// enter: terminate the line
			this.echoBytes('\r\n');
			this.line.push(LF);
			this.commitLine();
			return;
		}

		if (b === CTRL_D) {
			// EOF: with a partial line, deliver what we have;
			// on an empty line, deliver a zero-length read
			if (this.line.length === 0) {
				this.eofSeen = true;
				if (this.opts.onEof) this.opts.onEof(new Uint8Array(0));
			} else {
				this.line.push(LF);
				this.commitLine();
			}
			return;
		}

		if (b === BACKSPACE || b === BACKSPACE_ALT) {
			if (this.line.length > 0) {
				// don't let the erase eat a multibyte sequence
				let n = utf8BackspaceWidth(this.line);
				for (let k = 0; k < n; k++)
					this.line.pop();
				this.echoBytes('\b \b');
			}
			return;
		}

		// regular character (canonical mode: buffer the line)
		this.line.push(b);
		if (this.echo) {
			// echo immediately for responsiveness; the terminal
			// emulator handles the actual rendering
			let ch = String.fromCharCode(b);
			this.echoBytes(ch);
		}
	}

	private commitLine(): void {
		let b = new Buffer(this.line);
		dbg('tty: line committed (' + b.length + ' bytes)');
		this.line = [];
		this.queue.push(b);
		this.queuedBytes += b.length;
		this.releaseReader();
	}

	private echoBytes(s: string): void {
		if (!this.echo && s !== '\r\n')
			return;
		this.writeBytes(new Uint8Array(utf8ToBytes(s)));
	}

	// ---- IFile-facing operations ------------------------------

	read(buf: Buffer, off: number, len: number, pos: number,
	     cb: (err: any, len?: number) => void, pgid: number = 0, pid: number = 0): void {
		if (this.queuedBytes > 0 || this.eofSeen) {
			this.deliverRead(buf, off, len, cb);
			return;
		}
		this.readers.push({ buf, off, len, pid, pgid, cb });
		dbg('tty: read pending (len ' + len + ', pid ' + pid + ', pgid ' + pgid + ')');
	}

	/** The waiter allowed to consume input right now. */
	private pickReader(): { buf: Buffer, off: number, len: number, pid: number,
		pgid: number, cb: (err: any, len?: number) => void } | null {
		if (!this.readers.length)
			return null;
		// 1. the exact foreground process (a nested shell is a better
		//    guess than a sibling in the same process group)
		if (this.fgPid) {
			for (let i = this.readers.length - 1; i >= 0; i--) {
				if (this.readers[i].pid === this.fgPid)
					return this.readers[i];
			}
		}
		// 2. any member of the foreground group
		for (let i = this.readers.length - 1; i >= 0; i--) {
			if (this.readers[i].pgid === this.pgrp)
				return this.readers[i];
		}
		// 3. otherwise the most recent waiter
		return this.readers[this.readers.length - 1];
	}

	/** pid of the process that would receive the next line. */
	foregroundReaderPid(): number {
		let w = this.pickReader();
		return w ? w.pid : 0;
	}

	/** Is any read pending at all (used by the kernel watchdog)? */
	hasPendingRead(): boolean {
		return this.readers.length > 0;
	}

	private deliverRead(buf: Buffer, off: number, len: number, cb: (err: any, len?: number) => void): void {
		let n = this.drain(buf, off, len);
		dbg('tty: read delivered ' + n + ' byte(s) to pid ' + this.lastDeliveredPid + '/pgid ' + this.lastDeliveredPgid);
		cb(undefined, n);
	}

	/**
	 * Interrupt a blocked read the way a signal does: the reader gets
	 * -EINTR and the caller decides whether to retry.
	 */
	interruptReader(): boolean {
		let w = this.pickReader();
		if (!w)
			return false;
		// Only the foreground process is interrupted by ^C.  A background
		// reader (login waiting while its shell runs) must not get EINTR:
		// browser-node turns that into an uncaught 'error' event and the
		// process dies.
		if (this.fgPid && w.pid !== this.fgPid && w.pgid !== this.pgrp)
			return false;
		this.readers.splice(this.readers.indexOf(w), 1);
		this.line = [];
		dbg('tty: read interrupted (EINTR)');
		w.cb(-4 /* EINTR */);
		return true;
	}

	private drain(buf: Buffer, off: number, len: number): number {
		let written = 0;
		while (this.queue.length > 0 && written < len) {
			let src: Buffer = this.queue[0];
			if (!src.length) {
				// a zero-length entry carries no data; never let it
				// masquerade as EOF
				this.queue.shift();
				continue;
			}
			let want = Math.min(src.length, len - written);
			if (want <= 0)
				break;
			src.copy(buf, off + written, 0, want);
			written += want;
			if (want === src.length)
				this.queue.shift();
			else
				this.queue[0] = src.slice(want);
		}
		this.queuedBytes -= written;

		// nothing buffered: a pending ^D means EOF (read returns 0)
		if (written === 0 && this.eofSeen) {
			this.eofSeen = false;
			return 0;
		}
		return written;
	}

	private releaseReader(): void {
		if (!this.readers.length)
			return;
		// a wake-up with an empty queue would be seen by the reader
		// as EOF -- only release when there are bytes to hand over
		// (or a pending ^D, which *is* EOF)
		if (this.queuedBytes === 0 && !this.eofSeen)
			return;
		let w = this.pickReader();
		if (!w)
			return;
		this.readers.splice(this.readers.indexOf(w), 1);
		this.lastDeliveredPgid = w.pgid;
		this.lastDeliveredPid = w.pid;
		this.deliverRead(w.buf, w.off, w.len, w.cb);
	}

	hasInput(): boolean {
		return this.queuedBytes > 0;
	}

	/** Fill a struct winsize (rows, cols, xpixel, ypixel). */
	fillWinsize(view: DataView, off: number): void {
		view.setUint16(off + 0, this.rows, true);
		view.setUint16(off + 2, this.cols, true);
		view.setUint16(off + 4, 0, true);
		view.setUint16(off + 6, 0, true);
	}

	/** Fill a plausible struct termios. */
	fillTermios(view: DataView, off: number): void {
		for (let i = 0; i < TERMIOS_BYTES; i++)
			view.setUint8(off + i, 0);
		// c_iflag: ICRNL | IXON
		view.setUint32(off + 0, 0x100 | 0x400, true);
		// c_oflag: OPOST | ONLCR
		view.setUint32(off + 4, 0x1 | 0x4, true);
		// c_cflag: B38400 | CS8 | CREAD | HUPCL
		view.setUint32(off + 8, 0x0f | 0x30 | 0x80 | 0x400, true);
		// c_lflag: ISIG | ICANON | ECHO | ECHOE | ECHOK
		let lflag = 0x1 | 0x2 | 0x8 | 0x10 | 0x20;
		if (!this.isig) lflag &= ~0x1;
		if (!this.icanon) lflag &= ~0x2;
		if (!this.echo) lflag &= ~0x8;
		view.setUint32(off + 12, lflag, true);
		// c_cc: VINTR, VQUIT, VERASE, VKILL, VEOF
		view.setUint8(off + 16 + 0, CTRL_C);
		view.setUint8(off + 16 + 1, CTRL_BACKSLASH);
		view.setUint8(off + 16 + 2, BACKSPACE);
		view.setUint8(off + 16 + 3, 0x15); // ^U
		view.setUint8(off + 16 + 4, CTRL_D);
	}
}

/**
 * A per-fd view of a Tty device.  All TtyFile instances that are
 * handed out for the same device share one Tty, so that stdin and
 * stdout refer to the same terminal.
 */
export class TtyFile implements IFile {
	tty: Tty;
	fd: number;
	// process group / pid of the task that owns this descriptor, so the
	// tty can tell foreground reads from background ones
	pgid: () => number;
	pid: () => number;

	constructor(tty: Tty, fd: number = -1, pgid?: () => number, pid?: () => number) {
		this.tty = tty;
		this.fd = fd;
		this.pgid = pgid;
		this.pid = pid;
	}

	/**
	 * Raw-byte write path used by the kernel's pwrite fast path.  Going
	 * through a Buffer here is unreliable: the bundled Buffer is not a
	 * Uint8Array, and its indexed access does not always agree with its
	 * storage, which silently dropped output from nested shells.
	 */
	putBytes(data: Uint8Array): void {
		this.tty.writeBytes(new Uint8Array(data));
	}

	write(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		let n = buf.length || 0;
		let data = new Uint8Array(n);
		for (let i = 0; i < n; i++)
			data[i] = buf[i] & 0xff;
		this.tty.writeBytes(data);
		cb(undefined, n);
	}

	read(buf: Buffer, pos: number, cb: (err: any, len?: number) => void): void {
		let off = 0;
		this.tty.read(buf, off, buf.length, pos, cb, this.pgid ? this.pgid() : 0);
	}

	stat(cb: (err: any, stats: any) => void): void {
		// a character device: S_IFCHR | 0620, major 5, minor 0
		cb(undefined, {
			size: 0,
			mode: 0o020620,
			uid: 0,
			gid: 5,
			atime: new Date(),
			mtime: new Date(),
			ctime: new Date(),
			isDirectory: () => false,
			isFile: () => false,
			isSymbolicLink: () => false,
			isCharacterDevice: () => true,
			isBlockDevice: () => false,
			isFIFO: () => false,
			isSocket: () => false,
		});
	}

	llseek(offhi: number, offlo: number, whence: number, cb: (err: number, off: number) => void): void {
		// ESPIPE: ttys are not seekable
		cb(-29, 0);
	}

	readdir(cb: (err: any, files: string[]) => void): void {
		cb(-20 /* ENOTDIR */, []);
	}

	ref(): void { /* the device outlives any single task */ }
	unref(): void { }
}

// ---- helpers ------------------------------------------------

function utf8ToBytes(s: string): number[] {
	let out: number[] = [];
	for (let i = 0; i < s.length; i++) {
		let c = s.codePointAt(i);
		if (c > 0xffff)
			i++; // surrogate pair
		if (c < 0x80) {
			out.push(c);
		} else if (c < 0x800) {
			out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
		} else if (c < 0x10000) {
			out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
		} else {
			out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f),
				0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
		}
	}
	return out;
}

/** How many bytes to erase for the last (possibly multibyte) char. */
function utf8BackspaceWidth(line: number[]): number {
	if (!line.length)
		return 0;
	let i = line.length - 1;
	let n = 1;
	// walk back over continuation bytes 10xxxxxx
	while (i > 0 && (line[i] & 0xc0) === 0x80) {
		i--;
		n++;
	}
	return n;
}

/** UTF-8 decode with a per-tty carry buffer for split sequences. */
function decodeUtf8(bytes: Uint8Array, tty: Tty): string {
	if (typeof TextDecoder !== 'undefined') {
		let dec = new TextDecoder('utf-8', { fatal: false });
		// stateless per call is fine for our purposes; a split
		// multibyte sequence is replaced rather than carried over
		return dec.decode(bytes);
	}
	let out = '';
	for (let i = 0; i < bytes.length; i++)
		out += String.fromCharCode(bytes[i]);
	return out;
}

// (ASCII-only byte conversion used to live here; it truncated every
// character above U+00FF and made a submitted Chinese line unparsable,
// so the editor now always submits UTF-8.)
