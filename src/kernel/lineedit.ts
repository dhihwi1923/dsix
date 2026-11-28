// A line editor that lives in the terminal driver rather than in the
// shell.
//
// Why here: dash has no readline, and the shell binary is a prebuilt
// artifact we cannot extend cheaply.  Owning the line buffer in the
// tty gives history, cursor movement and completion to *any* program
// that reads a line -- including `read`, and whatever shell we ship
// later.
//
// Rendering: the editor repaints the current line after every key.
// It needs to know the prompt, which it learns from the bytes the
// processes wrote since the last newline (the shell prints its prompt
// there just before it calls read(2)).

'use strict';

export const KEY = {
	CTRL_A: 0x01, CTRL_B: 0x02, CTRL_C: 0x03, CTRL_D: 0x04, CTRL_E: 0x05,
	CTRL_F: 0x06, CTRL_G: 0x07, CTRL_H: 0x08, TAB: 0x09, LF: 0x0a,
	CTRL_K: 0x0b, CTRL_L: 0x0c, CR: 0x0d, CTRL_N: 0x0e, CTRL_P: 0x10,
	CTRL_R: 0x12, CTRL_U: 0x15, CTRL_W: 0x17, ESC: 0x1b, CTRL_Y: 0x19,
	CTRL_Z: 0x1a, BACKSPACE: 0x7f,
};

export interface EditorHooks {
	/** bytes to show on the terminal */
	write: (s: string) => void;
	/** prompt currently on screen (text after the last newline) */
	prompt: () => string;
	/** width in columns, for wrapping decisions */
	cols: () => number;
	/** candidate completions for the word under the cursor */
	complete: (prefix: string) => Promise<string[]>;
	/** the line was accepted */
	submit: (line: string) => void;
	/** ^C: abort the line */
	interrupt: () => void;
	/** ^D on an empty line */
	eof: () => void;
	/** ^Z: ask the tty to stop the foreground job */
	suspend: () => void;
}

/** Columns a single character takes on screen (East Asian wide = 2). */
export function charWidth(cp: number): number {
	if (cp === 0)
		return 0;
	if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0))
		return 0;
	// combining marks ride along with the previous cell
	if ((cp >= 0x0300 && cp <= 0x036f) || (cp >= 0xfe00 && cp <= 0xfe0f) ||
		(cp >= 0x200b && cp <= 0x200f))
		return 0;
	if ((cp >= 0x1100 && cp <= 0x115f) ||        // Hangul Jamo
		(cp >= 0x2e80 && cp <= 0xa4cf) ||        // CJK radicals .. Yi
		(cp >= 0xa960 && cp <= 0xa97f) ||
		(cp >= 0xac00 && cp <= 0xd7a3) ||        // Hangul syllables
		(cp >= 0xf900 && cp <= 0xfaff) ||        // CJK compatibility
		(cp >= 0xfe30 && cp <= 0xfe6f) ||        // CJK compatibility forms
		(cp >= 0xff00 && cp <= 0xff60) ||        // fullwidth forms
		(cp >= 0xffe0 && cp <= 0xffe6) ||
		(cp >= 0x1f300 && cp <= 0x1f64f) ||      // emoji
		(cp >= 0x1f900 && cp <= 0x1f9ff) ||
		(cp >= 0x20000 && cp <= 0x3fffd))        // CJK ext B+
		return 2;
	return 1;
}

export function displayWidth(text: string): number {
	let w = 0;
	for (const ch of text)
		w += charWidth(ch.codePointAt(0));
	return w;
}

export class LineEditor {
	private buf: string = '';
	private cursor: number = 0;

	// escape sequence decoding state
	private esc: string = '';
	private escTimer: any = null;

	history: string[] = [];
	private histIdx: number = 0;
	private histDraft: string = '';

	// ^R reverse search
	private searching: boolean = false;
	private searchTerm: string = '';

	// where the cursor sits inside the logical line (prompt + buffer) we
	// last painted.  Repaint moves relative to this instead of guessing
	// with "back N columns", which a terminal clamps at column 0 and which
	// made the line duplicate itself on every left-arrow.
	private drawnRow: number = 0;
	private drawnCol: number = 0;
	private drawnValid: boolean = false;

	enabled: boolean = false;

	private hooks: EditorHooks;

	constructor(hooks: EditorHooks, history?: string[]) {
		this.hooks = hooks;
		if (history && history.length)
			this.history = history.slice();
		this.histIdx = this.history.length;
	}

	/**
	 * Detach the partially typed line.  The terminal uses this when the
	 * line discipline changes underneath it (a program turning on raw
	 * mode must still receive what the user already typed).
	 */
	takeBuffer(): string {
		const s = this.buf;
		this.buf = '';
		this.cursor = 0;
		this.drawnValid = false;
		return s;
	}

	/** Append a command and re-point the cursor at the newest entry. */
	pushHistory(line: string): void {
		this.history.push(line);
		while (this.history.length > 200)
			this.history.shift();
		this.histIdx = this.history.length;
		this.histDraft = '';
	}

	setHistory(h: string[]): void {
		this.history = h.slice();
		this.histIdx = this.history.length;
	}

	getLine(): string {
		return this.buf;
	}

	reset(): void {
		this.buf = '';
		this.cursor = 0;
		this.searching = false;
		this.searchTerm = '';
		this.drawnValid = false;
	}

	/**
	 * Insert a whole string at the cursor, for text that did not arrive
	 * one key at a time (the Chinese input box, a pasted line).
	 *
	 * One repaint at the end instead of one per character: on a 30
	 * character sentence the per-key path would repaint 30 times, and
	 * each repaint is a full terminal round trip.
	 */
	insertText(text: string): void {
		let add = '';
		for (const ch of text) {
			const cp = ch.codePointAt(0);
			if (cp < 0x20 || cp === 0x7f)
				continue;              // control characters are not text
			add += ch;
		}
		if (!add)
			return;
		this.buf = this.buf.slice(0, this.cursor) + add + this.buf.slice(this.cursor);
		this.cursor += add.length;
		this.repaint();
	}

	/** A newline was printed: the next paint starts at a fresh line. */
	private newLine(): void {
		this.hooks.write('\r\n');
		this.drawnValid = false;
	}

	// ---- byte/keys in ------------------------------------------

	input(data: string): void {
		// Escape sequences usually arrive as one chunk ("\x1b[D"), so
		// the state machine has to be checked per character -- not
		// once per input() call.
		if ((<any>globalThis).__ED_DEBUG)
			console.log('[ed] input ' + JSON.stringify(data));
		for (let i = 0; i < data.length; i++) {
			let ch = data.charAt(i);
			let code = data.charCodeAt(i);
			if (this.esc) {
				this.esc += ch;
				this.tryEscape();
				continue;
			}
			if (code === KEY.ESC) {
				this.esc = ch;
				this.armEscapeTimeout();
				continue;
			}
			// one code point at a time: a surrogate pair is one key
			const cp = data.codePointAt(i);
			const full = String.fromCodePoint(cp);
			if (cp > 0xffff) i++;
			this.handleKey(full, cp);
		}
	}

	private armEscapeTimeout(): void {
		// a bare Esc should not swallow the next keystroke forever
		if (this.escTimer) clearTimeout(this.escTimer);
		this.escTimer = setTimeout(() => {
			this.esc = '';
			this.escTimer = null;
			this.repaint();
		}, 60);
	}

	private tryEscape(): void {
		let s = this.esc;
		if (s.length < 2)
			return; // just ESC so far: wait for the next byte

		let second = s.charAt(1);

		// CSI: ESC [ <params> <final>
		if (second === '[') {
			if (s.length < 3)
				return; // no final byte yet
			let last = s.charAt(s.length - 1);
			// parameter bytes are 0x30-0x3f; the final byte is @..~
			if (last < '@' || last > '~')
				return; // still collecting parameters
			this.clearEsc();
			this.handleCsi(s.slice(2, -1), last);
			return;
		}

		// SS3: ESC O <final> (application cursor keys)
		if (second === 'O') {
			if (s.length < 3)
				return;
			this.clearEsc();
			this.handleCsi('', s.charAt(2));
			return;
		}

		// Alt-<key>: ESC followed by a single character
		this.clearEsc();
		this.handleAlt(second);
	}

	private clearEsc(): void {
		if (this.escTimer) {
			clearTimeout(this.escTimer);
			this.escTimer = null;
		}
		this.esc = '';
	}

	private handleCsi(params: string, final: string): void {
		switch (final) {
			case 'A': return this.historyPrev();
			case 'B': return this.historyNext();
			case 'C': return this.moveRight();
			case 'D': return this.moveLeft();
			case 'H': return this.moveHome();
			case 'F': return this.moveEnd();
			case '~':
				switch (params) {
					case '1': case '7': return this.moveHome();
					case '4': case '8': return this.moveEnd();
					case '3': return this.deleteForward();
				}
				return;
		}
	}

	private handleAlt(ch: string): void {
		switch (ch) {
			case 'b': case 'B': return this.wordLeft();
			case 'f': case 'F': return this.wordRight();
			case 'd': case 'D': return this.deleteWordForward();
			case '\x7f': case 'h': case 'H': return this.deleteWordBackward();
		}
	}

	private handleKey(ch: string, code: number): void {
		if (this.searching)
			return this.handleSearchKey(ch, code);

		switch (code) {
			case KEY.CR:
			case KEY.LF:
				return this.accept();
			case KEY.CTRL_C:
				this.hooks.write('^C\r\n');
				this.reset();
				this.hooks.interrupt();
				return;
			case KEY.CTRL_D:
				if (this.buf.length === 0) {
					this.hooks.eof();
					return;
				}
				return this.deleteForward();
			case KEY.BACKSPACE:
			case KEY.CTRL_H:
				return this.deleteBackward();
			case KEY.TAB:
				return this.complete();
			case KEY.CTRL_A:
				return this.moveHome();
			case KEY.CTRL_E:
				return this.moveEnd();
			case KEY.CTRL_B:
				return this.moveLeft();
			case KEY.CTRL_F:
				return this.moveRight();
			case KEY.CTRL_K:
				this.buf = this.buf.slice(0, this.cursor);
				return this.repaint();
			case KEY.CTRL_U:
				this.buf = this.buf.slice(this.cursor);
				this.cursor = 0;
				return this.repaint();
			case KEY.CTRL_W:
				return this.deleteWordBackward();
			case KEY.CTRL_L:
				this.hooks.write('\x1b[2J\x1b[H');
				return this.repaint();
			case KEY.CTRL_P:
				return this.historyPrev();
			case KEY.CTRL_N:
				return this.historyNext();
			case KEY.CTRL_R:
				this.searching = true;
				this.searchTerm = '';
				this.renderSearch();
				return;
			case KEY.CTRL_Y:
				return;
			case KEY.CTRL_Z:
				this.buf = '';
				this.cursor = 0;
				this.hooks.write('^Z\r\n');
				this.hooks.suspend();
				return;
		}

		if (code < 0x20)
			return; // other control characters are ignored

		// printable (including UTF-8 continuation units)
		this.buf = this.buf.slice(0, this.cursor) + ch + this.buf.slice(this.cursor);
		this.cursor += ch.length;
		this.repaint();
	}

	// ---- cursor / editing --------------------------------------

	private moveLeft(): void {
		if (this.cursor === 0) { this.repaint(); return; }
		let n = 1;
		let c = this.buf.charCodeAt(this.cursor - 1);
		if (c >= 0xdc00 && c <= 0xdfff) n = 2;    // step over a surrogate pair
		this.cursor -= n;
		this.repaint();
	}

	private moveRight(): void {
		if (this.cursor >= this.buf.length) { this.repaint(); return; }
		let n = 1;
		let c = this.buf.charCodeAt(this.cursor);
		if (c >= 0xd800 && c <= 0xdbff) n = 2;
		this.cursor += n;
		this.repaint();
	}

	private moveHome(): void { this.cursor = 0; this.repaint(); }
	private moveEnd(): void { this.cursor = this.buf.length; this.repaint(); }

	private wordLeft(): void {
		while (this.cursor > 0 && /\s/.test(this.buf[this.cursor - 1])) this.cursor--;
		while (this.cursor > 0 && !/\s/.test(this.buf[this.cursor - 1])) this.cursor--;
		this.repaint();
	}

	private wordRight(): void {
		while (this.cursor < this.buf.length && /\s/.test(this.buf[this.cursor])) this.cursor++;
		while (this.cursor < this.buf.length && !/\s/.test(this.buf[this.cursor])) this.cursor++;
		this.repaint();
	}

	private deleteBackward(): void {
		if (this.cursor === 0) { this.repaint(); return; }
		// erase a whole UTF-16 surrogate pair when needed
		let n = 1;
		if (this.cursor >= 2) {
			let c = this.buf.charCodeAt(this.cursor - 1);
			if (c >= 0xdc00 && c <= 0xdfff) n = 2;
		}
		this.buf = this.buf.slice(0, this.cursor - n) + this.buf.slice(this.cursor);
		this.cursor -= n;
		this.repaint();
	}

	private deleteForward(): void {
		if (this.cursor >= this.buf.length) { this.repaint(); return; }
		let n = 1;
		let c = this.buf.charCodeAt(this.cursor);
		if (c >= 0xd800 && c <= 0xdbff) n = 2;
		this.buf = this.buf.slice(0, this.cursor) + this.buf.slice(this.cursor + n);
		this.repaint();
	}

	private deleteWordBackward(): void {
		let end = this.cursor;
		while (this.cursor > 0 && /\s/.test(this.buf[this.cursor - 1])) this.cursor--;
		while (this.cursor > 0 && !/\s/.test(this.buf[this.cursor - 1])) this.cursor--;
		this.buf = this.buf.slice(0, this.cursor) + this.buf.slice(end);
		this.repaint();
	}

	private deleteWordForward(): void {
		let start = this.cursor;
		while (this.cursor < this.buf.length && /\s/.test(this.buf[this.cursor])) this.cursor++;
		while (this.cursor < this.buf.length && !/\s/.test(this.buf[this.cursor])) this.cursor++;
		this.buf = this.buf.slice(0, start) + this.buf.slice(this.cursor);
		this.cursor = start;
		this.repaint();
	}

	// ---- history -----------------------------------------------

	private historyPrev(): void {
		if (!this.history.length) return;
		if (this.histIdx === this.history.length)
			this.histDraft = this.buf;
		if (this.histIdx > 0) this.histIdx--;
		this.buf = this.history[this.histIdx];
		this.cursor = this.buf.length;
		this.repaint();
	}

	private historyNext(): void {
		if (this.histIdx >= this.history.length) return;
		this.histIdx++;
		if (this.histIdx === this.history.length) {
			this.buf = this.histDraft;
		} else {
			this.buf = this.history[this.histIdx];
		}
		this.cursor = this.buf.length;
		this.repaint();
	}

	// ---- reverse search (^R) ----------------------------------

	private renderSearch(): void {
		let hit = this.searchTerm ? this.findSearch(this.searchTerm) : null;
		let shown = hit !== null ? hit : '';
		this.hooks.write('\r\x1b[K(reverse-i-search)`' + this.searchTerm + "': " + shown);
		if (hit !== null) {
			this.buf = hit;
			this.cursor = hit.length;
		}
	}

	private findSearch(term: string): string | null {
		for (let i = this.history.length - 1; i >= 0; i--) {
			if (this.history[i].indexOf(term) >= 0)
				return this.history[i];
		}
		return null;
	}

	private handleSearchKey(ch: string, code: number): void {
		switch (code) {
			case KEY.CTRL_R: {
				let next = this.findSearch(this.searchTerm);
				if (next !== null) {
					this.buf = next;
					this.cursor = next.length;
				}
				this.renderSearch();
				return;
			}
			case KEY.ESC:
			case KEY.CTRL_G:
				this.searching = false;
				this.reset();
				this.hooks.write('\r\x1b[K');
				this.repaint();
				return;
			case KEY.CR:
			case KEY.LF:
				this.searching = false;
				this.accept();
				return;
			case KEY.BACKSPACE:
			case KEY.CTRL_H:
				this.searchTerm = this.searchTerm.slice(0, -1);
				this.buf = '';
				this.cursor = 0;
				this.renderSearch();
				return;
			case KEY.CTRL_C:
				this.searching = false;
				this.reset();
				this.hooks.write('^C\r\n');
				this.hooks.interrupt();
				return;
		}
		if (code >= 0x20) {
			this.searchTerm += ch;
			this.buf = '';
			this.renderSearch();
		}
	}

	// ---- completion -------------------------------------------

	private complete(): void {
		let wordStart = this.cursor;
		while (wordStart > 0 && !/\s/.test(this.buf[wordStart - 1])) wordStart--;
		let prefix = this.buf.slice(wordStart, this.cursor);

		this.hooks.complete(prefix).then((cands) => {
			if (!cands || !cands.length) {
				this.hooks.write('\x07'); // bell
				return;
			}
			if (cands.length === 1) {
				this.replaceWord(wordStart, prefix, cands[0]);
				return;
			}
			// common prefix first
			let common = cands[0];
			for (let i = 1; i < cands.length; i++) {
				let j = 0;
				while (j < common.length && j < cands[i].length &&
					   common.charAt(j) === cands[i].charAt(j)) j++;
				common = common.slice(0, j);
			}
			if (common.length > prefix.length) {
				this.replaceWord(wordStart, prefix, common);
				return;
			}
			// list the candidates in columns
			let cols = Math.max(1, Math.floor(this.hooks.cols() / 16));
			this.hooks.write('\r\n');
			for (let i = 0; i < cands.length; i++) {
				this.hooks.write(cands[i] + ((i % cols) === cols - 1 ? '\r\n' : '\t'));
			}
			if (cands.length % cols !== 0)
				this.newLine();
			this.repaint(true);
		}).catch(() => {
			this.hooks.write('\x07');
		});
	}

	private replaceWord(wordStart: number, oldWord: string, replacement: string): void {
		this.buf = this.buf.slice(0, wordStart) + replacement + this.buf.slice(wordStart + oldWord.length);
		this.cursor = wordStart + replacement.length;
		this.repaint();
	}

	// ---- accept / paint ---------------------------------------

	private accept(): void {
		let line = this.buf;
		this.buf = '';
		this.cursor = 0;
		this.searching = false;
		this.newLine();
		this.hooks.submit(line);
	}

	/**
	 * Repaint the whole line: prompt + buffer, then place the cursor.
	 *
	 * The previous version moved the cursor back with "CUB N", which a
	 * terminal clamps at column 0 -- on a wrapped line that left the cursor
	 * on the wrong row and every keypress painted the line again, one row
	 * lower.  Here the movement is expressed as rows up/down plus a column,
	 * so clamping cannot happen.
	 */
	repaint(forcePrompt: boolean = false): void {
		let prompt = this.hooks.prompt();
		if ((<any>globalThis).__ED_DEBUG)
			console.log('[ed] repaint prompt=' + JSON.stringify(prompt) + ' buf=' + JSON.stringify(this.buf) + ' cur=' + this.cursor);
		let cols = Math.max(1, this.hooks.cols());

		let pw = displayWidth(prompt);
		let total = pw + displayWidth(this.buf);
		let curAbs = pw + displayWidth(this.buf.slice(0, this.cursor));
		let curRow = Math.floor(curAbs / cols);
		let curCol = curAbs % cols;

		if (!this.drawnValid) {
			// a fresh line: the prompt is on screen and the cursor is at
			// its end
			this.drawnRow = 0;
			this.drawnCol = pw;
			this.drawnValid = true;
		}

		let out = '';
		// 1. back to the first row of the logical line
		out += '\r';
		if (this.drawnRow > 0)
			out += '\x1b[' + this.drawnRow + 'A';
		// 2. wipe what is left of the old paint, redraw
		out += '\x1b[J';
		out += prompt + this.buf;
		// 3. from the end of the new paint to the cursor.  A terminal parks
		//    the cursor on the last column while a wrap is pending, so the
		//    end position is (total - 1), not total.
		let endPos = Math.max(0, total - 1);
		let endRow = Math.floor(endPos / cols);
		out += '\r';
		let up = endRow - curRow;
		if (up > 0)
			out += '\x1b[' + up + 'A';
		else if (up < 0)
			out += '\x1b[' + (-up) + 'B';
		if (curCol > 0)
			out += '\x1b[' + curCol + 'C';
		this.hooks.write(out);

		this.drawnRow = curRow;
		this.drawnCol = curCol;
	}
}
