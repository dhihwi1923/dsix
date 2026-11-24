#!/usr/bin/env node
// tar — ustar archives, binary-safe.
//
//   tar -cf ARCHIVE FILES...     create
//   tar -tf ARCHIVE              list
//   tar -xf ARCHIVE [-C DIR]     extract
//
//   tar -cf - FILES...           write the archive to stdout
//   tar -tf -                    read the archive from stdin
//   tar -xf -                    extract from stdin
//
// gzip is not supported (there is no zlib binding in the worker); -z is
// rejected rather than silently ignored.
//
// The archive format is plain ustar with GNU long-name records ('L'),
// so archives made here can be read by GNU tar and vice versa.
'use strict';

var fs = require('fs');

// ---- option parsing ----------------------------------------------------

var mode = null;          // 'c' create, 't' list, 'x' extract
var archive = null;
var verbose = false;
var files = [];
var chdir = null;

var argv = process.argv.slice(2);
for (var i = 0; i < argv.length; i++) {
	var a = argv[i];
	if (a === '--') { files = files.concat(argv.slice(i + 1)); break; }
	if (a.charAt(0) === '-' && a.length > 1) {
		for (var k = 1; k < a.length; k++) {
			var c = a.charAt(k);
			if (c === 'c' || c === 't' || c === 'x') {
				if (mode && mode !== c) usage('conflicting modes');
				mode = c;
			} else if (c === 'f') {
				archive = argv[++i];
				if (archive === undefined) usage('option -f requires an argument');
				// "-fX" is not accepted, matching POSIX tar
				break;
			} else if (c === 'v') verbose = true;
			else if (c === 'C') { chdir = argv[++i]; }
			else if (c === 'z' || c === 'j') fail('gzip/bzip2 is not supported');
			else if (c === 'h' || c === '?') usage();
			else usage("unknown option -- '" + c + "'");
		}
	} else {
		files.push(a);
	}
}

function usage(msg) {
	if (msg) process.stderr.write('tar: ' + msg + '\n');
	process.stderr.write('usage: tar -c|-t|-x [-v] -f ARCHIVE [FILE...] [-C DIR]\n');
	process.exit(msg ? 2 : 0);
}
function fail(msg) {
	process.stderr.write('tar: ' + msg + '\n');
	process.exit(1);
}

if (!mode) usage('one of -c, -t or -x is required');
if (archive === null) usage('option -f is required');
var useStdin = (archive === '-');
var useStdout = (archive === '-' && mode === 'c');

// ---- ustar helpers -----------------------------------------------------

var BLOCK = 512;

// The bundled Buffer is a partial polyfill (no `write`, no `concat`), so
// the archive is built out of plain Uint8Arrays with our own encoders.
function utf8Encode(str) {
	var out = [];
	for (var i = 0; i < str.length; i++) {
		var c = str.codePointAt(i);
		if (c > 0xffff) i++;
		if (c < 0x80) out.push(c);
		else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
		else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
		else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
	}
	return out;
}

// Byte-oriented UTF-8 decoder.  TextDecoder exists in the page but not
// reliably in the worker's polyfills, and Buffer.toString(enc, start, end)
// is not implemented at all -- so decode by hand.
function utf8Decode(u8, start, end) {
	var s = '';
	var i = (start || 0), stop = (end === undefined ? u8.length : end);
	while (i < stop) {
		var b = u8[i++];
		var cp;
		if (b < 0x80) cp = b;
		else if (b >= 0xf0) {
			cp = ((b & 0x07) << 18) | ((u8[i] & 0x3f) << 12) | ((u8[i + 1] & 0x3f) << 6) | (u8[i + 2] & 0x3f);
			i += 3;
		} else if (b >= 0xe0) {
			cp = ((b & 0x0f) << 12) | ((u8[i] & 0x3f) << 6) | (u8[i + 1] & 0x3f);
			i += 2;
		} else {
			cp = ((b & 0x1f) << 6) | (u8[i] & 0x3f);
			i += 1;
		}
		s += String.fromCodePoint(cp);
	}
	return s;
}

function alloc(n) {
	var b = new Uint8Array(n);
	b.fill(0);
	return b;
}

function putString(buf, off, len, str) {
	var bytes = utf8Encode(str);
	var n = Math.min(bytes.length, len);
	for (var i = 0; i < n; i++) buf[off + i] = bytes[i];
}

function putOctal(buf, off, len, value) {
	var s = (value >>> 0).toString(8);
	while (s.length < len - 1) s = '0' + s;
	s = s.slice(-(len - 1));
	for (var i = 0; i < s.length; i++) buf[off + i] = s.charCodeAt(i);
	buf[off + len - 1] = 0;
}

function header(name, size, mtime, type, modeBits, linkname) {
	var h = alloc(BLOCK);
	putString(h, 0, 100, name);
	putOctal(h, 100, 8, modeBits);
	putOctal(h, 108, 8, 0);         // uid
	putOctal(h, 116, 8, 0);         // gid
	putOctal(h, 124, 12, size);
	putOctal(h, 136, 12, mtime);
	putString(h, 148, 8, '        ');   // checksum placeholder
	h[156] = type.charCodeAt(0);
	if (linkname) putString(h, 157, 100, linkname);
	putString(h, 257, 6, 'ustar\0');
	putString(h, 263, 2, '00');
	putString(h, 265, 32, 'root');
	putString(h, 297, 32, 'root');
	putOctal(h, 329, 8, 0);
	putOctal(h, 337, 8, 0);
	var sum = 0;
	for (var i = 0; i < BLOCK; i++) sum += h[i];
	var cs = sum.toString(8);
	while (cs.length < 6) cs = '0' + cs;
	putString(h, 148, 6, cs);
	h[154] = 0;
	h[155] = 0x20;
	return h;
}

function pad512(u8) {
	var rem = u8.length % BLOCK;
	if (!rem) return u8;
	var out = alloc(u8.length + (BLOCK - rem));
	out.set(u8, 0);
	return out;
}

function sub(u8, start, end) {
	return u8.subarray ? u8.subarray(start, end) : u8.slice(start, end);
}

function concatAll(chunks) {
	var total = 0, i;
	for (i = 0; i < chunks.length; i++) total += chunks[i].length;
	var out = alloc(total);
	var off = 0;
	for (i = 0; i < chunks.length; i++) { out.set(chunks[i], off); off += chunks[i].length; }
	return out;
}

// fs.writeFile in the worker stringifies plain typed arrays ("51,0,48...")
// but understands Buffers, so wrap before writing.
function toBuffer(u8) {
	if (typeof Buffer === 'undefined') return u8;
	try {
		if (Buffer.from) return Buffer.from(u8);
	} catch (e) { }
	var b = new Buffer(u8.length);
	for (var i = 0; i < u8.length; i++) b[i] = u8[i];
	return b;
}

function toU8(x) {
	if (x && typeof x !== 'string' && typeof x.length === 'number') {
		var out = alloc(x.length);
		for (var i = 0; i < x.length; i++) out[i] = x[i] & 0xff;
		return out;
	}
	return new Uint8Array(utf8Encode(String(x == null ? '' : x)));
}

// ---- create ------------------------------------------------------------

function toBytes(x) {
	if (x && typeof x !== 'string' && typeof x.length === 'number')
		return x;
	return new Buffer(String(x == null ? '' : x), 'utf8');
}

function addEntry(chunks, rel, abs, cb) {
	fs.stat(abs, function (err, st) {
		if (err) {
			process.stderr.write('tar: ' + rel + ': Cannot stat: No such file or directory\n');
			return cb(1);
		}
		var isDir = st.isDirectory();
		var name = rel + (isDir && rel.charAt(rel.length - 1) !== '/' ? '/' : '');
		var mtime = Math.floor((st.mtime && st.mtime.getTime ? st.mtime.getTime() : Date.now()) / 1000);
		if (isDir) {
			if (utf8Encode(name).length > 100) {
				chunks.push(header('././@LongLink', utf8Encode(name).length + 1, mtime, 'L', 0o644, null));
				chunks.push(pad512(new Uint8Array(utf8Encode(name + '\0'))));
			}
			chunks.push(header(name.slice(0, 100), 0, mtime, '5', 0o755, null));
			if (verbose) process.stderr.write(name + '\n');
			return fs.readdir(abs, function (e2, names) {
				if (e2) return cb(1);
				var i = 0;
				(function next() {
					if (i >= names.length) return cb(0);
					var n = names[i++];
					if (n === '.' || n === '..') return next();
					addEntry(chunks, rel.replace(/\/$/, '') + '/' + n, abs + '/' + n, function (c) {
						if (c) return cb(c);
						next();
					});
				})();
			});
		}
		fs.readFile(abs, function (e3, data) {
			if (e3) {
				process.stderr.write('tar: ' + rel + ': Cannot read: Permission denied\n');
				return cb(1);
			}
			var bytes = toU8(data);
			if (utf8Encode(name).length > 100) {
				chunks.push(header('././@LongLink', utf8Encode(name).length + 1, mtime, 'L', 0o644, null));
				chunks.push(pad512(new Uint8Array(utf8Encode(name + '\0'))));
			}
			chunks.push(header(name.slice(0, 100), bytes.length, mtime, '0', 0o644, null));
			chunks.push(pad512(bytes));
			if (verbose) process.stderr.write(name + '\n');
			cb(0);
		});
	});
}

function create() {
	if (!files.length) fail('no files given');
	var chunks = [];
	var list = files.slice();
	var idx = 0;
	(function next() {
		if (idx >= list.length) {
			chunks.push(alloc(BLOCK * 2));
			var out = concatAll(chunks);
			if (useStdout) {
				process.stdout.write(toBuffer(out), function () { process.exit(0); });
			} else {
				fs.writeFile(archive, toBuffer(out), function (err) {
					if (err) fail(String(err));
					process.exit(0);
				});
			}
			return;
		}
		var rel = list[idx++];
		var abs = rel;
		if (chdir && abs.charAt(0) !== '/') abs = chdir.replace(/\/$/, '') + '/' + abs;
		addEntry(chunks, rel, abs, function (code) {
			if (code) return process.exit(code);
			next();
		});
	})();
}

// ---- read (for -t and -x) ---------------------------------------------

function readAll(cb) {
	if (useStdin) {
		var parts = [];
		process.stdin.on('data', function (d) { parts.push(toU8(d)); });
		process.stdin.on('end', function () { cb(null, concatAll(parts)); });
		process.stdin.resume();
		return;
	}
	fs.readFile(archive, function (err, data) {
		if (err) return cb('Cannot open: No such file or directory');
		cb(null, toU8(data));
	});
}

function cstr(buf, off, len) {
	var end = off + len;
	for (var i = off; i < end; i++) if (buf[i] === 0) { end = i; break; }
	return utf8Decode(buf, off, end);
}

function octal(buf, off, len) {
	var s = '';
	for (var i = off; i < off + len; i++) {
		var c = buf[i];
		if (c === 0 || c === 0x20) continue;
		s += String.fromCharCode(c);
	}
	return s ? parseInt(s, 8) : 0;
}

function list() {
	readAll(function (err, data) {
		if (err) fail(err);
		var off = 0, longName = null, out = [], n = 0;
		while (off + BLOCK <= data.length) {
			var h = sub(data, off, off + BLOCK);
			var allZero = true;
			for (var i = 0; i < BLOCK; i++) if (h[i] !== 0) { allZero = false; break; }
			if (allZero) break;
			var name = cstr(h, 0, 100);
			var size = octal(h, 124, 12);
			var type = String.fromCharCode(h[156]) || '0';
			off += BLOCK;
			if (type === 'L') {
				longName = utf8Decode(data, off, off + size).replace(/\0.*$/, '');
				off += Math.ceil(size / BLOCK) * BLOCK;
				continue;
			}
			if (longName) { name = longName; longName = null; }
			var prefix = cstr(h, 345, 155);
			if (prefix) name = prefix + '/' + name;
			if (verbose || mode === 't') out.push(name);
			n++;
			off += Math.ceil(size / BLOCK) * BLOCK;
		}
		if (!out.length) {
			process.stderr.write('tar: empty archive\n');
		} else {
			process.stdout.write(out.join('\n') + '\n');
		}
		process.exit(0);
	});
}

function mkdirp(dir, cb) {
	if (!dir || dir === '/' || dir === '.') return cb(null);
	var parts = dir.split('/').filter(Boolean);
	var cur = dir.charAt(0) === '/' ? '' : '.';
	var i = 0;
	(function next() {
		if (i >= parts.length) return cb(null);
		cur = (cur === '.' ? '' : cur) + '/' + parts[i++];
		fs.mkdir(cur, function (err) {
			// EEXIST is fine
			next();
		});
	})();
}

function extract() {
	readAll(function (err, data) {
		if (err) fail(err);
		var off = 0, longName = null, count = 0;
		var dest = chdir ? chdir.replace(/\/$/, '') : '';

		function step() {
			if (off + BLOCK > data.length) return finish();
			var h = sub(data, off, off + BLOCK);
			var allZero = true;
			for (var i = 0; i < BLOCK; i++) if (h[i] !== 0) { allZero = false; break; }
			if (allZero) return finish();

			var name = cstr(h, 0, 100);
			var size = octal(h, 124, 12);
			var modeBits = octal(h, 100, 8);
			var mtime = octal(h, 136, 12);
			var type = String.fromCharCode(h[156]) || '0';
			off += BLOCK;

			if (type === 'L') {
				longName = utf8Decode(data, off, off + size).replace(/\0.*$/, '');
				off += Math.ceil(size / BLOCK) * BLOCK;
				return step();
			}
			if (longName) { name = longName; longName = null; }
			var prefix = cstr(h, 345, 155);
			if (prefix) name = prefix + '/' + name;

			var payload = sub(data, off, off + size);
			off += Math.ceil(size / BLOCK) * BLOCK;

			// never let an archive escape the destination
			if (name.indexOf('..') === 0 || name.indexOf('/../') >= 0) {
				process.stderr.write('tar: ' + name + ': skipping unsafe path\n');
				return step();
			}

			var out = dest ? dest + '/' + name.replace(/^\/+/, '') : name.replace(/^\/+/, '');
			out = out.replace(/\/+$/, '');

			if (type === '5' || name.charAt(name.length - 1) === '/') {
				return mkdirp(out, function () {
					if (verbose) process.stderr.write(name + '\n');
					count++;
					step();
				});
			}
			var parent = out.slice(0, out.lastIndexOf('/'));
			mkdirp(parent, function () {
				fs.writeFile(out, toBuffer(payload), function (e) {
					if (e) {
						process.stderr.write('tar: ' + out + ': Cannot write: ' + e + '\n');
						return step();
					}
					if (verbose) process.stderr.write(name + '\n');
					count++;
					step();
				});
			});
		}

		function finish() {
			if (!count) process.stderr.write('tar: empty archive\n');
			process.exit(0);
		}

		step();
	});
}

if (mode === 'c') create();
else if (mode === 't') list();
else extract();
