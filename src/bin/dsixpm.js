#!/usr/bin/env node
// dsixpm — the DSIX package manager.
//
//   dsixpm install FILE.dpk...     install packages from disk
//   dsixpm remove NAME...          uninstall
//   dsixpm list                    what is installed
//   dsixpm info NAME|FILE.dpk      details
//   dsixpm files NAME              which files a package owns
//   dsixpm owner PATH              which package a file belongs to
//   dsixpm verify [NAME...]        re-hash installed files
//   dsixpm build DIR -o OUT.dpk    build a package from a staging tree
//
// Packages are plain ustar archives named .dpk: a manifest plus a
// payload tree that lands under /usr/local.  Nothing is downloaded (the
// browser sandbox has no package server yet) -- you bring a .dpk in and
// this installs it.
'use strict';
var fs = require('fs');

var PREFIX = '/usr/local';              // packages install here
var DB_PATH = '/var/lib/dsixpm/installed.json';
var DB_DIR = '/var/lib/dsixpm';
var DPK_FORMAT = 1;
var META_FILE = 'DSIX-PKG.json';        // staging metadata, not installed

// ---- small helpers -----------------------------------------------------

function out(s) { process.stdout.write(s); }
function errout(s) { process.stderr.write(s); }
var DEBUG = false;
function dbg(msg) { if (DEBUG) errout('[dbg] ' + msg + '\n'); }
function die(msg, code) {
	errout('dsixpm: ' + msg + '\n');
	process.exit(code === undefined ? 1 : code);
}
function fmtSize(n) {
	if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
	if (n >= 1024) return Math.round(n / 1024) + ' KB';
	return n + ' B';
}
function pad(s, n) { s = String(s); while (s.length < n) s += ' '; return s; }
// the kernel hands back negative errno numbers, not Error objects
function errstr(e) {
	if (e && e.message) return e.message;
	var n = (typeof e === 'number') ? -e : (e && e.errno ? -e.errno : 0);
	var m = { 2: 'No such file or directory', 3: 'No such process', 9: 'Bad file descriptor',
		12: 'Cannot allocate memory', 13: 'Permission denied', 17: 'File exists',
		20: 'Not a directory', 21: 'Is a directory', 22: 'Invalid argument',
		28: 'No space left on device', 32: 'Broken pipe', 40: 'Too many levels of symbolic links' };
	return m[n] || ('error ' + e);
}
function lpad(s, n) { s = String(s); while (s.length < n) s = ' ' + s; return s; }

// ---- ustar -------------------------------------------------------------

var BLOCK = 512;

function alloc(n) { var b = new Uint8Array(n); b.fill(0); return b; }

function utf8Encode(str) {
	var out2 = [];
	for (var i = 0; i < str.length; i++) {
		var c = str.codePointAt(i);
		if (c > 0xffff) i++;
		if (c < 0x80) out2.push(c);
		else if (c < 0x800) out2.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
		else if (c < 0x10000) out2.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
		else out2.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
	}
	return out2;
}

function utf8Decode(u8, start, end) {
	var s = '';
	var i = start || 0, stop = (end === undefined ? u8.length : end);
	while (i < stop) {
		var b = u8[i++], cp;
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

function sub(u8, a, b) { return u8.subarray ? u8.subarray(a, b) : u8.slice(a, b); }

function concatAll(chunks) {
	var total = 0, i;
	for (i = 0; i < chunks.length; i++) total += chunks[i].length;
	var out2 = alloc(total), off = 0;
	for (i = 0; i < chunks.length; i++) { out2.set(chunks[i], off); off += chunks[i].length; }
	return out2;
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

function header(name, size, type, modeBits, mtime) {
	var h = alloc(BLOCK);
	putString(h, 0, 100, name);
	putOctal(h, 100, 8, modeBits);
	putOctal(h, 108, 8, 0);
	putOctal(h, 116, 8, 0);
	putOctal(h, 124, 12, size);
	putOctal(h, 136, 12, mtime || Math.floor(Date.now() / 1000));
	putString(h, 148, 8, '        ');
	h[156] = type.charCodeAt(0);
	putString(h, 257, 6, 'ustar\0');
	putString(h, 263, 2, '00');
	putString(h, 265, 32, 'root');
	putString(h, 297, 32, 'root');
	var sum = 0;
	for (var i = 0; i < BLOCK; i++) sum += h[i];
	var cs = sum.toString(8);
	while (cs.length < 6) cs = '0' + cs;
	putString(h, 148, 6, cs);
	h[154] = 0;
	h[155] = 0x20;
	return h;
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

/** Parse a ustar archive into { name, type, mode, size, data } records. */
function parseArchive(data) {
	var entries = [], off = 0, longName = null;
	while (off + BLOCK <= data.length) {
		var h = sub(data, off, off + BLOCK);
		var allZero = true;
		for (var i = 0; i < BLOCK; i++) if (h[i] !== 0) { allZero = false; break; }
		if (allZero) break;
		var name = cstr(h, 0, 100);
		var size = octal(h, 124, 12);
		var mode = octal(h, 100, 8);
		var mtime = octal(h, 136, 12);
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
		var payload = sub(data, off, off + size);
		off += Math.ceil(size / BLOCK) * BLOCK;
		// '2' is a symbolic link: its data is the target string, which the
		// manifest hashes like any other payload
		entries.push({ name: name, type: type, mode: mode, mtime: mtime,
			size: size, data: (type === '0' || type === '7' || type === '2') ? payload : null });
	}
	return entries;
}

/** Build a ustar archive out of { name, type, mode, data } records. */
function buildArchive(entries) {
	var chunks = [];
	for (var i = 0; i < entries.length; i++) {
		var e = entries[i];
		var data = e.data || alloc(0);
		var name = e.name;
		if (utf8Encode(name).length > 99) {
			// GNU long name record
			var ln = utf8Encode(name + '\0');
			chunks.push(header('././@LongLink', ln.length, 'L', 0o644));
			chunks.push(padBlock(u8(ln)));
			name = name.slice(0, 99);
		}
		var type = e.type || '0';
		chunks.push(header(name, type === '5' ? 0 : data.length, type, e.mode || (type === '5' ? 0o755 : 0o644)));
		if (type !== '5' && data.length) chunks.push(padBlock(data));
	}
	chunks.push(alloc(BLOCK * 2));
	return concatAll(chunks);
}

function padBlock(u8in) {
	var rem = u8in.length % BLOCK;
	if (!rem) return u8in;
	var out2 = alloc(u8in.length + (BLOCK - rem));
	out2.set(u8in, 0);
	return out2;
}

function u8(arr) {
	var out2 = new Uint8Array(arr.length);
	for (var i = 0; i < arr.length; i++) out2[i] = arr[i] & 0xff;
	return out2;
}

// ---- sha256 (the worker has no crypto module) -------------------------

var K = [
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
	0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
	0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
	0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
	0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
	0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

function sha256(bytes) {
	var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
	var len = bytes.length;
	var padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
	padded.set(bytes, 0);
	padded[len] = 0x80;
	var hi = Math.floor(len / 0x20000000), lo = (len * 8) >>> 0;
	var tail = padded.length - 8;
	padded[tail] = (hi >>> 24) & 255; padded[tail + 1] = (hi >>> 16) & 255;
	padded[tail + 2] = (hi >>> 8) & 255; padded[tail + 3] = hi & 255;
	padded[tail + 4] = (lo >>> 24) & 255; padded[tail + 5] = (lo >>> 16) & 255;
	padded[tail + 6] = (lo >>> 8) & 255; padded[tail + 7] = lo & 255;
	for (var off = 0; off < padded.length; off += 64) {
		var w = new Array(64);
		for (var i = 0; i < 16; i++)
			w[i] = ((padded[off + i * 4] << 24) | (padded[off + i * 4 + 1] << 16) |
				(padded[off + i * 4 + 2] << 8) | padded[off + i * 4 + 3]) >>> 0;
		for (var i2 = 16; i2 < 64; i2++) {
			var s0 = rotr(w[i2 - 15], 7) ^ rotr(w[i2 - 15], 18) ^ (w[i2 - 15] >>> 3);
			var s1 = rotr(w[i2 - 2], 17) ^ rotr(w[i2 - 2], 19) ^ (w[i2 - 2] >>> 10);
			w[i2] = (w[i2 - 16] + s0 + w[i2 - 7] + s1) >>> 0;
		}
		var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
		for (var i3 = 0; i3 < 64; i3++) {
			var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
			var ch = (e & f) ^ (~e & g);
			var t1 = (h + S1 + ch + K[i3] + w[i3]) >>> 0;
			var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
			var maj = (a & b) ^ (a & c) ^ (b & c);
			var t2 = (S0 + maj) >>> 0;
			h = g; g = f; f = e; e = (d + t1) >>> 0;
			d = c; c = b; b = a; a = (t1 + t2) >>> 0;
		}
		H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
		H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
		H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
		H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
	}
	var hex = '';
	for (var i4 = 0; i4 < 8; i4++) hex += ('00000000' + H[i4].toString(16)).slice(-8);
	return hex;
}

// ---- versions ----------------------------------------------------------
//
// Deliberately small: numeric dotted versions plus a range language of
// '*', '=X', '>X', '>=X', '<X', '<=X', several constraints joined by
// commas meaning AND.  Anything fancier (semver caret/tilde ranges,
// epochs, revision suffixes) is out of scope until a package needs it.

function parseVersion(v) {
	var s = String(v || '').trim();
	var dash = s.indexOf('-');
	var rel = dash < 0 ? s : s.slice(0, dash);
	var pre = dash < 0 ? '' : s.slice(dash + 1);
	var nums = rel.split('.').map(function (x) {
		var m = /^\d+/.exec(x);
		return m ? parseInt(m[0], 10) : 0;
	});
	return { nums: nums, pre: pre };
}

function cmpVersion(a, b) {
	var pa = parseVersion(a), pb = parseVersion(b);
	var n = Math.max(pa.nums.length, pb.nums.length);
	for (var i = 0; i < n; i++) {
		var x = pa.nums[i] || 0, y = pb.nums[i] || 0;
		if (x !== y) return x < y ? -1 : 1;
	}
	// a prerelease sorts before the release it precedes
	if (pa.pre && !pb.pre) return -1;
	if (!pa.pre && pb.pre) return 1;
	if (pa.pre && pb.pre) return pa.pre < pb.pre ? -1 : (pa.pre > pb.pre ? 1 : 0);
	return 0;
}

function satisfies(version, range) {
	if (!range || range === '*' || range === 'any') return true;
	var parts = String(range).split(',');
	for (var i = 0; i < parts.length; i++) {
		var c = parts[i].trim();
		if (!c) continue;
		var m = /^(>=|<=|=|>|<)?\s*(.+)$/.exec(c);
		if (!m) return false;
		var op = m[1] || '=', want = m[2].trim();
		var r = cmpVersion(version, want);
		if (op === '=' && r !== 0) return false;
		if (op === '>' && r <= 0) return false;
		if (op === '>=' && r < 0) return false;
		if (op === '<' && r >= 0) return false;
		if (op === '<=' && r > 0) return false;
	}
	return true;
}

// ---- fs helpers --------------------------------------------------------

function toBuffer(bytes) {
	if (typeof Buffer === 'undefined') return bytes;
	try { if (Buffer.from) return Buffer.from(bytes); } catch (e) { }
	var b = new Buffer(bytes.length);
	for (var i = 0; i < bytes.length; i++) b[i] = bytes[i];
	return b;
}

function toBytes(x) {
	if (x && typeof x !== 'string' && typeof x.length === 'number') {
		var b = alloc(x.length);
		for (var i = 0; i < x.length; i++) b[i] = x[i] & 0xff;
		return b;
	}
	return new Uint8Array(utf8Encode(String(x == null ? '' : x)));
}

function readBytes(path, cb) {
	fs.readFile(path, function (err, data) {
		if (err) return cb(err);
		cb(null, toBytes(data));
	});
}

function writeBytes(path, bytes, cb) {
	try {
		fs.writeFile(path, toBuffer(bytes), function (e) { cb(e || null); });
	} catch (e) { cb(e); }
}

function mkdirp(dir, cb) {
	if (!dir || dir === '/' || dir === '.') return cb(null);
	var parts = dir.split('/').filter(Boolean);
	var cur = dir.charAt(0) === '/' ? '' : '.';
	var i = 0;
	(function next() {
		if (i >= parts.length) return cb(null);
		cur = (cur === '.' ? '' : cur) + '/' + parts[i++];
		fs.mkdir(cur, function () { next(); });   // EEXIST is fine
	})();
}

function absPath(p) {
	if (p.charAt(0) === '/') return p;
	return process.cwd().replace(/\/$/, '') + '/' + p;
}

function dirname(p) {
	var i = p.lastIndexOf('/');
	return i <= 0 ? '/' : p.slice(0, i);
}

// ---- installed package database ---------------------------------------

function loadDb(cb) {
	fs.readFile(DB_PATH, 'utf8', function (err, text) {
		if (err) return cb(null, { format: 1, packages: {} });
		var db;
		try { db = JSON.parse(String(text)); } catch (e) {
			return cb('database ' + DB_PATH + ' is corrupt: ' + e.message);
		}
		if (!db || typeof db !== 'object' || !db.packages)
			db = { format: 1, packages: {} };
		cb(null, db);
	});
}

function saveDb(db, cb) {
	// The worker has no rename(2) binding, so the database is written in
	// place.  It is a few kilobytes of JSON; a torn write is only possible
	// if the browser dies mid-write, and then the file is readable enough
	// for `dsixpm` to report it as corrupt rather than silently wrong.
	var text = JSON.stringify(db, null, 2) + '\n';
	mkdirp(DB_DIR, function () {
		fs.writeFile(DB_PATH, text, function (e) { cb(e ? errstr(e) : null); });
	});
}

// ---- package inspection ------------------------------------------------

function validName(n) { return typeof n === 'string' && /^[a-z0-9][a-z0-9+._-]{0,63}$/.test(n); }
function validVersion(v) { return typeof v === 'string' && /^[0-9][0-9A-Za-z.+~_-]{0,63}$/.test(v); }

/** Read and validate a .dpk: { manifest, files: {rel: bytes} }. */
function readDpk(path, cb) {
	readBytes(path, function (err, bytes) {
		if (err) return cb('cannot read ' + path);
		var magic = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
		if (magic)
			return cb(path + ': compressed packages are not supported yet');
		var entries;
		try { entries = parseArchive(bytes); } catch (e) {
			return cb(path + ': not a package archive');
		}
		var manifestRaw = null, payload = {}, dirs = [];
		for (var i = 0; i < entries.length; i++) {
			var e = entries[i];
			var name = e.name.replace(/^\.\//, '').replace(/^\/+/, '');
			if (name === 'manifest.json') { manifestRaw = e.data; continue; }
			if (name.indexOf('payload/') !== 0) continue;
			var rel = name.slice('payload/'.length).replace(/\/+$/, '');
			if (!rel) continue;
			if (rel.split('/').indexOf('..') >= 0)
				return cb(path + ': unsafe path in archive: ' + name);
			if (e.type === '5') { dirs.push(rel); continue; }
			payload[rel] = e.data;
		}
		if (!manifestRaw) return cb(path + ': missing manifest.json');
		var m;
		try { m = JSON.parse(utf8Decode(manifestRaw, 0, manifestRaw.length)); } catch (e) {
			return cb(path + ': manifest.json is not valid JSON');
		}
		if (!m || m.dpk !== DPK_FORMAT)
			return cb(path + ': unsupported package format' + (m && m.dpk ? ' ' + m.dpk : ''));
		if (!validName(m.name)) return cb(path + ': bad package name');
		if (!validVersion(m.version)) return cb(path + ': bad version');
		if (!Array.isArray(m.files)) return cb(path + ': manifest has no file list');
		cb(null, { path: path, manifest: m, payload: payload, dirs: dirs, size: bytes.length });
	});
}

/** Check every manifest file against the payload bytes. */
function verifyPayload(pkg, cb) {
	var m = pkg.manifest;
	var total = 0;
	for (var i = 0; i < m.files.length; i++) {
		var f = m.files[i];
		if (!f || typeof f.path !== 'string')
			return cb('manifest file entry is malformed');
		if (f.path.split('/').indexOf('..') >= 0 || f.path.charAt(0) === '/')
			return cb('manifest path escapes the prefix: ' + f.path);
		var data = pkg.payload[f.path];
		if (!data) return cb('missing payload file: ' + f.path);
		if (typeof f.size === 'number' && f.size !== data.length)
			return cb('size mismatch: ' + f.path + ' (' + data.length + ' != ' + f.size + ')');
		var sum = sha256(data);
		if (f.sha256 && f.sha256 !== sum)
			return cb('checksum mismatch: ' + f.path);
		f.sha256 = sum;
		f.size = data.length;
		total += data.length;
	}
	pkg.total = total;
	// payload files the manifest does not mention would be installed but
	// never removed: refuse instead of leaking them
	for (var rel in pkg.payload) {
		if (!pkg.payload.hasOwnProperty(rel)) continue;
		var listed = false;
		for (var j = 0; j < m.files.length; j++) if (m.files[j].path === rel) { listed = true; break; }
		if (!listed) return cb('payload file not listed in manifest: ' + rel);
	}
	cb(null);
}

// ---- dependency bookkeeping -------------------------------------------

/** name -> version for everything installed, including virtual provides. */
function installedMap(db) {
	var map = {};
	for (var n in db.packages) {
		if (!db.packages.hasOwnProperty(n)) continue;
		var p = db.packages[n];
		map[n] = p.version;
		var prov = p.provides || [];
		for (var k = 0; k < prov.length; k++) {
			var vname = String(prov[k]).replace(/[<>= ].*$/, '');
			if (vname && !map[vname]) map[vname] = p.version;
		}
	}
	return map;
}

function providesOf(pkg) {
	var out2 = [pkg.manifest.name];
	var prov = pkg.manifest.provides || [];
	for (var k = 0; k < prov.length; k++) {
		var vname = String(prov[k]).replace(/[<>= ].*$/, '');
		if (vname) out2.push(vname);
	}
	return out2;
}

/** Resolve and order a batch of packages, checking deps and conflicts. */
function planInstall(db, pkgs, opts, cb) {
	var have = installedMap(db);
	var batch = {};
	for (var i = 0; i < pkgs.length; i++) {
		batch[pkgs[i].manifest.name] = pkgs[i];
		// a virtual name provided by a package in this batch resolves too
		var prov = providesOf(pkgs[i]);
		for (var pn = 1; pn < prov.length; pn++)
			if (!batch[prov[pn]]) batch[prov[pn]] = pkgs[i];
	}
	var order = [], state = {};

	function visit(pkg) {
		var name = pkg.manifest.name;
		if (state[name] === 'done') return null;
		if (state[name] === 'visiting') return 'dependency cycle at ' + name;
		state[name] = 'visiting';
		var deps = pkg.manifest.depends || {};
		for (var d in deps) {
			if (!deps.hasOwnProperty(d)) continue;
			var range = String(deps[d]);
			if (batch[d]) {
				if (!satisfies(batch[d].manifest.version, range))
					return name + ' needs ' + d + ' ' + range + ', but ' + d + ' ' +
						batch[d].manifest.version + ' is being installed';
				var e = visit(batch[d]);
				if (e) return e;
				continue;
			}
			if (!have[d])
				return name + ' needs ' + d + ' ' + range + ', which is not installed';
			if (!satisfies(have[d], range))
				return name + ' needs ' + d + ' ' + range + ', but ' + d + ' ' + have[d] + ' is installed';
		}
		state[name] = 'done';
		order.push(pkg);
		return null;
	}

	for (var k = 0; k < pkgs.length; k++) {
		var p = pkgs[k];
		var bad = visit(p);
		if (bad) return cb(bad);
	}

	// conflicts declared by the new packages, and existing packages that
	// declare a conflict with one of them
	for (var a = 0; a < pkgs.length; a++) {
		var pa = pkgs[a].manifest;
		var conf = pa.conflicts || [];
		for (var c = 0; c < conf.length; c++) {
			var target = String(conf[c]).replace(/[<>=].*$/, '');
			if (batch[target])
				return cb(pa.name + ' conflicts with ' + target);
			if (have[target])
				return cb(pa.name + ' conflicts with installed ' + target);
		}
		for (var other in db.packages) {
			if (!db.packages.hasOwnProperty(other)) continue;
			var oc = db.packages[other].conflicts || [];
			for (var c2 = 0; c2 < oc.length; c2++) {
				if (String(oc[c2]).replace(/[<>=].*$/, '') === pa.name)
					return cb('installed ' + other + ' conflicts with ' + pa.name);
			}
		}
	}

	// already installed?
	for (var q = 0; q < pkgs.length; q++) {
		var pq = pkgs[q].manifest;
		if (db.packages[pq.name] && !opts.force && !opts.upgrade)
			return cb(pq.name + ' is already installed (' + db.packages[pq.name].version +
				'); use --upgrade to replace it');
	}
	cb(null, order);
}

/** Does this page have SharedArrayBuffer?  wasm packages are inert without it. */
function pageCanRunWasm(cb) {
	fs.readFile('/etc/dsix-caps', 'utf8', function (e, text) {
		if (e) return cb(true);           // unknown: do not warn
		try { cb(JSON.parse(String(text)).sab !== false); }
		catch (e2) { cb(true); }
	});
}

// ---- commands ----------------------------------------------------------

function cmdInstall(argv) {
	var opts = { dryRun: false, force: false, upgrade: false };
	var files = [];
	for (var i = 0; i < argv.length; i++) {
		var a = argv[i];
		if (a === '--dry-run' || a === '-n') opts.dryRun = true;
		else if (a === '--force' || a === '-f') opts.force = true;
		else if (a === '--upgrade' || a === '-U') opts.upgrade = true;
		else if (a.charAt(0) === '-') return die('unknown option ' + a);
		else files.push(a);
	}
	if (!files.length) return die('install: no package given');

	dbg('install: reading ' + files.length + ' package(s)');
	loadDb(function (dberr, db) {
		dbg('install: db loaded');
		if (dberr) return die(dberr);
		var pkgs = [], queue = files.slice();
		(function next() {
			var f = queue.shift();
			if (!f) return planned();
			dbg('install: parse ' + f);
			readDpk(absPath(f), function (e, pkg) {
				dbg('install: parsed (err=' + e + ')');
				if (e) return die(e);
				verifyPayload(pkg, function (e2) {
					dbg('install: verified (err=' + e2 + ')');
					if (e2) return die(pkg.manifest.name + ': ' + e2);
					pkgs.push(pkg);
					next();
				});
			});
		})();

		function planned() {
			dbg('install: planning');
			planInstall(db, pkgs, opts, function (e, order) {
				dbg('install: planned (err=' + e + ')');
				if (e) return die(e);
				var idx = 0, done = [];
				(function applyNext() {
					if (idx >= order.length) return finish();
					var pkg = order[idx++];
					if (opts.dryRun) {
						out('would install ' + pkg.manifest.name + ' ' + pkg.manifest.version +
							' (' + pkg.manifest.files.length + ' files, ' +
							fmtSize(pkg.total) + ')\n');
						return applyNext();
					}
					installOne(db, pkg, opts, function (e2, res) {
						dbg('install: one done (err=' + e2 + ')');
						if (e2) return die(pkg.manifest.name + ': ' + e2);
						done.push(res);
						applyNext();
					});
				})();

				function finish() {
					if (opts.dryRun) {
						out('dry run: nothing was changed\n');
						process.exit(0);
					}
					// report only once the database is on disk: an install
					// that cannot be recorded has not happened
					saveDb(db, function (e3) {
						if (e3) return die('cannot write ' + DB_PATH + ': ' + errstr(e3));
						var wasm = 0;
						for (var k = 0; k < done.length; k++) {
							var r = done[k];
							if (r.arch === 'wasm') wasm++;
							out((r.upgraded ? 'upgraded ' : 'installed ') + r.name + ' ' + r.version +
								' (' + r.files + ' files, ' + fmtSize(r.bytes) + ')\n');
						}
						if (!wasm) return process.exit(0);
						pageCanRunWasm(function (ok) {
							if (!ok)
								errout('note: this page has no SharedArrayBuffer, so wasm programs\n' +
									'      will not run here; the full site (COOP/COEP) can.\n');
							process.exit(0);
						});
					});
				}
			});
		}
	});
}

function installOne(db, pkg, opts, cb) {
	var m = pkg.manifest;
	var old = db.packages[m.name];
	var written = 0, bytes = 0;
	var i = 0;
	var removed = [];

	function next() {
		if (i >= m.files.length) return commit();
		var f = m.files[i++];
		var dest = PREFIX + '/' + f.path;
		var data = pkg.payload[f.path];
		// a link is not a file: create it with symlink(2) and let the
		// kernel hold the target
		if (f.target !== undefined) {
			return mkdirp(dirname(dest), function () {
				fs.unlink(dest, function () {          // replacing an old copy
					fs.symlink(f.target, dest, function (le) {
						if (le) return cb('cannot create link ' + dest + ': ' + errstr(le));
						written++; bytes += String(f.target).length;
						next();
					});
				});
			});
		}
		mkdirp(dirname(dest), function () {
			writeBytes(dest, data, function (e) {
				if (e) return cb('cannot write ' + dest + ': ' + errstr(e));
				written++; bytes += data.length;
				// the manifest's mode is applied for real now: `ls -l`
				// shows it and the kernel enforces it
				var mode = f.mode & 0o7777;
				fs.chmod(dest, mode || (f.path.indexOf('bin/') === 0 ? 0o755 : 0o644),
					function () { next(); });
			});
		});
	}

	// files from the previous version that the new one does not ship
	function commit() {
		if (old) {
			for (var k = 0; k < old.files.length; k++) {
				var p = old.files[k].path, keep = false;
				for (var j = 0; j < m.files.length; j++) if (m.files[j].path === p) { keep = true; break; }
				if (!keep) removed.push(p);
			}
		}
		var r = 0;
		(function rmNext() {
			if (r >= removed.length) return record();
			fs.unlink(PREFIX + '/' + removed[r++], function () { rmNext(); });
		})();
	}

	function record() {
		db.packages[m.name] = {
			version: m.version,
			arch: m.arch || 'wasm',
			summary: m.summary || '',
			depends: m.depends || {},
			provides: m.provides || [],
			conflicts: m.conflicts || [],
			installedAt: new Date().toISOString(),
			files: m.files.map(function (f) {
				var rec = { path: f.path, size: f.size, sha256: f.sha256,
					mode: f.mode || (f.path.indexOf('bin/') === 0 ? 0o755 : 0o644) };
				if (f.target !== undefined) rec.target = f.target;
				return rec;
			})
		};
		cb(null, { name: m.name, version: m.version, arch: m.arch || 'wasm',
			files: written, bytes: bytes, upgraded: !!old });
	}

	next();
}

function cmdRemove(argv) {
	var opts = { force: false };
	var names = [];
	for (var i = 0; i < argv.length; i++) {
		var a = argv[i];
		if (a === '--force' || a === '-f') opts.force = true;
		else if (a.charAt(0) === '-') return die('unknown option ' + a);
		else names.push(a);
	}
	if (!names.length) return die('remove: no package given');

	loadDb(function (e, db) {
		if (e) return die(e);
		var removing = {};
		for (var i2 = 0; i2 < names.length; i2++) {
			var n = names[i2];
			if (!db.packages[n]) return die(n + ' is not installed');
			if (removing[n]) return die(n + ' was given twice');
			removing[n] = 1;
		}
		// everything in the same command goes away together, so a
		// dependent that is also being removed does not block
		if (!opts.force) {
			for (var i3 = 0; i3 < names.length; i3++) {
				var n2 = names[i3];
				for (var other in db.packages) {
					if (!db.packages.hasOwnProperty(other) || removing[other]) continue;
					var deps = db.packages[other].depends || {};
					if (deps[n2])
						return die(other + ' depends on ' + n2 + '; remove it first (or --force)');
				}
			}
		}
		var idx = 0;
		(function next() {
			if (idx >= names.length) {
				saveDb(db, function (e2) {
					if (e2) return die('cannot write ' + DB_PATH + ': ' + errstr(e2));
					process.exit(0);
				});
				return;
			}
			var name = names[idx++];
			removeOne(db, name, function (e3) {
				if (e3) return die(name + ': ' + e3);
				next();
			});
		})();
	});
}

function removeOne(db, name, cb) {
	var pkg = db.packages[name];
	var files = pkg.files.slice();
	var i = 0, n = 0;
	(function next() {
		if (i >= files.length) return done();
		var f = files[i++];
		fs.unlink(PREFIX + '/' + f.path, function () {
			n++;
			next();
		});
	})();
	function done() {
		delete db.packages[name];
		out('removed ' + name + ' ' + pkg.version + ' (' + n + ' files)\n');
		// prune now-empty directories, deepest first
		var dirs = {};
		for (var k = 0; k < files.length; k++) {
			var d = dirname(PREFIX + '/' + files[k].path);
			while (d.length > PREFIX.length) { dirs[d] = 1; d = dirname(d); }
		}
		var list = Object.keys(dirs).sort(function (a, b) { return b.length - a.length; });
		var j = 0;
		(function prune() {
			if (j >= list.length) return cb(null);
			fs.rmdir(list[j++], function () { prune(); });
		})();
	}
}

function cmdList(argv) {
	loadDb(function (e, db) {
		if (e) return die(e);
		var names = Object.keys(db.packages).sort();
		if (!names.length) {
			out('no packages installed\n');
			return process.exit(0);
		}
		out(pad('NAME', 18) + lpad('VERSION', 9) + lpad('FILES', 7) + lpad('SIZE', 10) + '  SUMMARY\n');
		var total = 0;
		for (var i = 0; i < names.length; i++) {
			var p = db.packages[names[i]], sz = 0;
			for (var k = 0; k < p.files.length; k++) sz += p.files[k].size || 0;
			total += sz;
			out(pad(names[i], 18) + lpad(p.version, 9) + lpad(p.files.length, 7) +
				lpad(fmtSize(sz), 10) + '  ' + (p.summary || '') + '\n');
		}
		out(pad(names.length + ' package' + (names.length === 1 ? '' : 's'), 18) +
			lpad('', 9) + lpad('', 7) + lpad(fmtSize(total), 10) + '\n');
		process.exit(0);
	});
}

function cmdInfo(argv) {
	var target = argv[0];
	if (!target) return die('info: name or .dpk file required');
	if (/\.dpk$/i.test(target)) return infoFile(absPath(target));
	loadDb(function (e, db) {
		if (e) return die(e);
		var p = db.packages[target];
		if (!p) return die(target + ' is not installed');
		out('name:        ' + target + '\n');
		out('version:     ' + p.version + '\n');
		out('status:      installed\n');
		if (p.summary) out('summary:     ' + p.summary + '\n');
		if (p.arch) out('arch:        ' + p.arch + '\n');
		var deps = p.depends || {};
		var dn = Object.keys(deps);
		out('depends:     ' + (dn.length ? dn.map(function (d) { return d + ' ' + deps[d]; }).join(', ') : 'none') + '\n');
		var sz = 0;
		for (var k = 0; k < p.files.length; k++) sz += p.files[k].size || 0;
		out('files:       ' + p.files.length + ' (' + fmtSize(sz) + ')\n');
		out('installed:   ' + (p.installedAt || '?') + '\n');
		process.exit(0);
	});
}

function infoFile(path) {
	readDpk(path, function (e, pkg) {
		if (e) return die(e);
		verifyPayload(pkg, function (e2) {
			if (e2) return die(path + ': ' + e2);
			var m = pkg.manifest;
			var sz = 0;
			for (var k = 0; k < m.files.length; k++) sz += m.files[k].size || 0;
			out('package:     ' + path + '\n');
			out('name:        ' + m.name + '\n');
			out('version:     ' + m.version + '\n');
			out('arch:        ' + (m.arch || 'wasm') + '\n');
			if (m.summary) out('summary:     ' + m.summary + '\n');
			var deps = m.depends || {}, dn = Object.keys(deps);
			out('depends:     ' + (dn.length ? dn.map(function (d) { return d + ' ' + deps[d]; }).join(', ') : 'none') + '\n');
			out('files:       ' + m.files.length + ' (' + fmtSize(sz) + ')\n');
			out('integrity:   ok (every file matches its sha256)\n');
			process.exit(0);
		});
	});
}

function cmdFiles(argv) {
	var name = argv[0];
	if (!name) return die('files: package name required');
	loadDb(function (e, db) {
		if (e) return die(e);
		var p = db.packages[name];
		if (!p) return die(name + ' is not installed');
		for (var k = 0; k < p.files.length; k++)
			out(PREFIX + '/' + p.files[k].path + '\n');
		process.exit(0);
	});
}

function cmdOwner(argv) {
	var target = argv[0];
	if (!target) return die('owner: path required');
	var abs = absPath(target).replace(/\/+$/, '');
	loadDb(function (e, db) {
		if (e) return die(e);
		for (var n in db.packages) {
			if (!db.packages.hasOwnProperty(n)) continue;
			var files = db.packages[n].files;
			for (var k = 0; k < files.length; k++) {
				if (PREFIX + '/' + files[k].path === abs) {
					out(n + '\n');
					return process.exit(0);
				}
			}
		}
		return die('no package owns ' + abs);
	});
}

function cmdVerify(argv) {
	loadDb(function (e, db) {
		if (e) return die(e);
		var names = argv.length ? argv : Object.keys(db.packages).sort();
		var bad = 0, checked = 0;
		var pi = 0;
		(function nextPkg() {
			if (pi >= names.length) {
				if (bad) {
					errout('dsixpm: ' + bad + ' file(s) differ\n');
					process.exit(1);
				}
				out(checked + ' files verified, all match\n');
				return process.exit(0);
			}
			var name = names[pi++];
			var p = db.packages[name];
			if (!p) return die(name + ' is not installed');
			var fi = 0;
			(function nextFile() {
				if (fi >= p.files.length) return nextPkg();
				var f = p.files[fi++];
				if (f.target !== undefined) {
					// a link is checked by its target, not by following it:
					// readFile() would return the file it points at
					return fs.readlink(PREFIX + '/' + f.path, function (e2, target) {
						if (e2 || String(target) !== f.target) {
							out('changed  ' + PREFIX + '/' + f.path + '\n');
							bad++;
						} else {
							checked++;
						}
						nextFile();
					});
				}
				readBytes(PREFIX + '/' + f.path, function (e2, bytes) {
					if (e2) {
						out('missing  ' + PREFIX + '/' + f.path + '\n');
						bad++;
						return nextFile();
					}
					checked++;
					var sum = sha256(bytes);
					if (sum !== f.sha256) {
						out('changed  ' + PREFIX + '/' + f.path + '\n');
						bad++;
					}
					nextFile();
				});
			})();
		})();
	});
}

// ---- build -------------------------------------------------------------

function walk(dir, base, outList, cb) {
	fs.readdir(dir, function (e, names) {
		if (e) return cb('cannot read ' + dir);
		names = names.filter(function (n) { return n !== '.' && n !== '..'; }).sort();
		var i = 0;
		(function next() {
			if (i >= names.length) return cb(null, outList);
			var name = names[i++];
			var full = dir.replace(/\/$/, '') + '/' + name;
			var rel = base ? base + '/' + name : name;
			fs.stat(full, function (e2, st) {
				if (e2) return cb('cannot stat ' + full);
				if (st.isDirectory()) {
					outList.push({ rel: rel, dir: true });
					walk(full, rel, outList, function (e3) { if (e3) return cb(e3); next(); });
					return;
				}
				// a symbolic link travels as a link (mode S_IFLNK + target),
				// not as a copy of whatever it points at
				fs.lstat(full, function (e6, lst) {
					if (!e6 && lst && lst.isSymbolicLink && lst.isSymbolicLink()) {
						return fs.readlink(full, function (e7, target) {
							if (e7) return cb('cannot readlink ' + full);
							outList.push({ rel: rel, dir: false, link: String(target) });
							next();
						});
					}
					readBytes(full, function (e4, bytes) {
						if (e4) return cb('cannot read ' + full);
						outList.push({ rel: rel, dir: false, bytes: bytes });
						next();
					});
				});
			});
		})();
	});
}

function cmdBuild(argv) {
	var dir = null, outFile = null;
	for (var i = 0; i < argv.length; i++) {
		var a = argv[i];
		if (a === '-o' || a === '--output') outFile = argv[++i];
		else if (a.charAt(0) === '-') return die('unknown option ' + a);
		else if (!dir) dir = a;
		else die('build: one directory at a time');
	}
	if (!dir) return die('build: directory required');
	dir = absPath(dir).replace(/\/$/, '');

	fs.readFile(dir + '/' + META_FILE, 'utf8', function (e, text) {
		if (e) return die('build: no ' + META_FILE + ' in ' + dir);
		var meta;
		try { meta = JSON.parse(String(text)); } catch (e2) { return die('build: ' + META_FILE + ' is not JSON'); }
		if (!validName(meta.name)) return die('build: bad name in ' + META_FILE);
		if (!validVersion(meta.version)) return die('build: bad version in ' + META_FILE);
		var dest = outFile || (meta.name + '_' + meta.version + '.dpk');

		walk(dir, '', [], function (e3, list) {
			if (e3) return die('build: ' + e3);
			var files = [], entries = [], total = 0;
			for (var k = 0; k < list.length; k++) {
				var it = list[k];
				if (it.rel === META_FILE) continue;
				if (it.dir) {
					entries.push({ name: 'payload/' + it.rel, type: '5', mode: 0o755 });
					continue;
				}
				if (it.link !== undefined) {
					var lb = new Uint8Array(utf8Encode(it.link));
					files.push({ path: it.rel, size: lb.length, sha256: sha256(lb),
						mode: 0o120777, target: it.link });
					entries.push({ name: 'payload/' + it.rel, type: '2', mode: 0o777, data: lb });
					total += lb.length;
					continue;
				}
				var mode = it.rel.indexOf('bin/') === 0 ? 0o755 : 0o644;
				files.push({ path: it.rel, size: it.bytes.length, sha256: sha256(it.bytes), mode: mode });
				entries.push({ name: 'payload/' + it.rel, type: '0', mode: mode, data: it.bytes });
				total += it.bytes.length;
			}
			var manifest = {
				dpk: DPK_FORMAT,
				name: meta.name,
				version: meta.version,
				arch: meta.arch || 'wasm',
				summary: meta.summary || '',
				depends: meta.depends || {},
				provides: meta.provides || [],
				conflicts: meta.conflicts || [],
				files: files
			};
			entries.unshift({
				name: 'manifest.json', type: '0', mode: 0o644,
				data: new Uint8Array(utf8Encode(JSON.stringify(manifest, null, 1) + '\n'))
			});
			var archive = buildArchive(entries);
			writeBytes(absPath(dest), archive, function (e4) {
				if (e4) return die('build: cannot write ' + dest + ': ' + e4);
				out('built ' + dest + ' (' + manifest.name + ' ' + manifest.version + ', ' +
					files.length + ' files, ' + fmtSize(total) + ' -> ' + fmtSize(archive.length) + ')\n');
				process.exit(0);
			});
		});
	});
}

// ---- main --------------------------------------------------------------

function usage() {
	out(
'usage: dsixpm COMMAND [ARGS]\n' +
'\n' +
'  install FILE.dpk...   install packages (--dry-run, --upgrade, --force)\n' +
'  remove NAME...        uninstall packages (--force)\n' +
'  list                  list installed packages\n' +
'  info NAME|FILE.dpk    show details\n' +
'  files NAME            list the files a package owns\n' +
'  owner PATH            find the package that owns a file\n' +
'  verify [NAME...]      re-check installed files against the database\n' +
'  build DIR             build a .dpk from a staging tree with DSIX-PKG.json\n' +
'\n' +
'Packages install under ' + PREFIX + ' and are recorded in ' + DB_PATH + '.\n');
}

var argv = process.argv.slice(2);
DEBUG = process.env.DSIXPM_DEBUG === '1';
var cmd = argv.shift();
if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
	usage();
	process.exit(cmd ? 0 : 1);
}
var commands = {
	install: cmdInstall, remove: cmdRemove, list: cmdList, info: cmdInfo,
	files: cmdFiles, owner: cmdOwner, verify: cmdVerify, build: cmdBuild,
};
if (!commands[cmd]) {
	die('unknown command "' + cmd + '" (try --help)', 2);
} else {
	commands[cmd](argv);
}
