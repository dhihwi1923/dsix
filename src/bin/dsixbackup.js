#!/usr/bin/env node
// dsixbackup — snapshot the writable filesystem into a .zip, and put it back.
//
//   dsixbackup [FILE.zip]        write a snapshot (default: dsix-backup-<time>.zip)
//   dsixbackup list FILE.zip     what is in a snapshot
//   dsixbackup restore FILE.zip  replay it over the live filesystem
//
// What goes in: everything the user owns -- /home, /root, /etc, /var,
// /usr/local (installed packages) and anything written outside the
// read-only image.  What does not: the image itself (/bin, /usr/bin,
// /usr/lib, /usr/share, ...), the kernel's /proc and /dev, /tmp unless
// --all is given, and /etc/dsix-caps (that file describes the page, not
// the system).
//
// The container is a plain ZIP with stored (uncompressed) entries, so
// any unzip on the host can open it, and the archive is the unit of
// restore: a pack of files plus a manifest, same idea as .dpk.
'use strict';
var fs = require('fs');

var SNAPSHOT = 'snapshot.json';
var FORMAT = 'dsix-snapshot';
var VERSION = 1;

// ---- output ----------------------------------------------------------

function out(s) { process.stdout.write(s); }
function errout(s) { process.stderr.write(s); }
function die(msg, code) {
	errout('dsixbackup: ' + msg + '\n');
	process.exit(code === undefined ? 1 : code);
}
function fmtSize(n) {
	if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
	if (n >= 1024) return Math.round(n / 1024) + ' KB';
	return n + ' B';
}
function pad(s, n) { s = String(s); while (s.length < n) s += ' '; return s; }
function lpad(s, n) { s = String(s); while (s.length < n) s = ' ' + s; return s; }
function errstr(e) {
	if (e && e.message) return e.message;
	var n = (typeof e === 'number') ? -e : (e && e.errno ? -e.errno : 0);
	var m = { 2: 'No such file or directory', 3: 'No such process', 9: 'Bad file descriptor',
		13: 'Permission denied', 17: 'File exists', 20: 'Not a directory', 21: 'Is a directory',
		22: 'Invalid argument', 28: 'No space left on device', 32: 'Broken pipe' };
	return m[n] || ('error ' + e);
}

// ---- bytes -----------------------------------------------------------

function alloc(n) { var b = new Uint8Array(n); b.fill(0); return b; }

function utf8Encode(str) {
	var o = [];
	for (var i = 0; i < str.length; i++) {
		var c = str.codePointAt(i);
		if (c > 0xffff) i++;
		if (c < 0x80) o.push(c);
		else if (c < 0x800) o.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
		else if (c < 0x10000) o.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
		else o.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
	}
	return o;
}

function utf8Decode(u8, start, end) {
	var s = '', i = start || 0, stop = (end === undefined ? u8.length : end);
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

function concatAll(chunks) {
	var total = 0, i;
	for (i = 0; i < chunks.length; i++) total += chunks[i].length;
	var o = alloc(total), off = 0;
	for (i = 0; i < chunks.length; i++) { o.set(chunks[i], off); off += chunks[i].length; }
	return o;
}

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
	fs.readFile(path, function (e, data) {
		if (e) return cb(e);
		cb(null, toBytes(data));
	});
}

function writeBytes(path, bytes, cb) {
	try { fs.writeFile(path, toBuffer(bytes), function (e) { cb(e || null); }); }
	catch (e) { cb(e); }
}

function mkdirp(dir, cb) {
	if (!dir || dir === '/' || dir === '.') return cb(null);
	var parts = dir.split('/').filter(Boolean);
	var cur = dir.charAt(0) === '/' ? '' : '.';
	var i = 0;
	(function next() {
		if (i >= parts.length) return cb(null);
		cur = (cur === '.' ? '' : cur) + '/' + parts[i++];
		fs.mkdir(cur, function () { next(); });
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
function basename(p) {
	var i = p.lastIndexOf('/');
	return i < 0 ? p : p.slice(i + 1);
}

// ---- sha256 (same implementation as dsixpm: no crypto module here) ----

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
	var t = padded.length - 8;
	padded[t] = (hi >>> 24) & 255; padded[t + 1] = (hi >>> 16) & 255;
	padded[t + 2] = (hi >>> 8) & 255; padded[t + 3] = hi & 255;
	padded[t + 4] = (lo >>> 24) & 255; padded[t + 5] = (lo >>> 16) & 255;
	padded[t + 6] = (lo >>> 8) & 255; padded[t + 7] = lo & 255;
	for (var off = 0; off < padded.length; off += 64) {
		var w = new Array(64), i, i2, i3;
		for (i = 0; i < 16; i++)
			w[i] = ((padded[off + i * 4] << 24) | (padded[off + i * 4 + 1] << 16) |
				(padded[off + i * 4 + 2] << 8) | padded[off + i * 4 + 3]) >>> 0;
		for (i2 = 16; i2 < 64; i2++) {
			var s0 = rotr(w[i2 - 15], 7) ^ rotr(w[i2 - 15], 18) ^ (w[i2 - 15] >>> 3);
			var s1 = rotr(w[i2 - 2], 17) ^ rotr(w[i2 - 2], 19) ^ (w[i2 - 2] >>> 10);
			w[i2] = (w[i2 - 16] + s0 + w[i2 - 7] + s1) >>> 0;
		}
		var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
		for (i3 = 0; i3 < 64; i3++) {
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
	for (var k = 0; k < 8; k++) hex += ('00000000' + H[k].toString(16)).slice(-8);
	return hex;
}

// ---- crc32 -----------------------------------------------------------

var CRC_TABLE = (function () {
	var t = new Int32Array(256);
	for (var n = 0; n < 256; n++) {
		var c = n;
		for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
		t[n] = c;
	}
	return t;
})();

function crc32(bytes) {
	var crc = -1;
	for (var i = 0; i < bytes.length; i++)
		crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
	return (crc ^ -1) >>> 0;
}

// ---- zip writer (stored entries) -------------------------------------

function put16(buf, off, v) {
	buf[off] = v & 0xff;
	buf[off + 1] = (v >>> 8) & 0xff;
}
function put32(buf, off, v) {
	buf[off] = v & 0xff;
	buf[off + 1] = (v >>> 8) & 0xff;
	buf[off + 2] = (v >>> 16) & 0xff;
	buf[off + 3] = (v >>> 24) & 0xff;
}
function dosTime(d) {
	var time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() / 2) & 31);
	var date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
	return { time: time, date: date };
}

/** entries: [{name, data, date?}] -> Uint8Array (STORE only) */
function makeZip(entries) {
	var locals = [], central = [], offset = 0, now = new Date();
	for (var i = 0; i < entries.length; i++) {
		var e = entries[i];
		var name = utf8Encode(e.name);
		var data = e.data || alloc(0);
		var crc = crc32(data);
		var dt = dosTime(e.date || now);
		var local = alloc(30 + name.length);
		put32(local, 0, 0x04034b50);
		put16(local, 4, 20);            // version needed
		put16(local, 6, 0);             // flags
		put16(local, 8, 0);             // method: stored
		put16(local, 10, dt.time);
		put16(local, 12, dt.date);
		put32(local, 14, crc);
		put32(local, 18, data.length);
		put32(local, 22, data.length);
		put16(local, 26, name.length);
		put16(local, 28, 0);            // extra len
		local.set ? local.set(new Uint8Array(name), 30) : (function () {
			for (var k = 0; k < name.length; k++) local[30 + k] = name[k];
		})();
		locals.push(local, data);

		var cd = alloc(46 + name.length);
		put32(cd, 0, 0x02014b50);
		put16(cd, 4, 20);               // version made by
		put16(cd, 6, 20);               // version needed
		put16(cd, 8, 0);                // flags
		put16(cd, 10, 0);               // method
		put16(cd, 12, dt.time);
		put16(cd, 14, dt.date);
		put32(cd, 16, crc);
		put32(cd, 20, data.length);
		put32(cd, 24, data.length);
		put16(cd, 28, name.length);
		put16(cd, 30, 0);               // extra
		put16(cd, 32, 0);               // comment
		put16(cd, 34, 0);               // disk
		put16(cd, 36, 0);               // internal attrs
		put32(cd, 38, 0o644 << 16);     // external attrs: a plain file
		put32(cd, 42, offset);          // local header offset
		for (var k2 = 0; k2 < name.length; k2++) cd[46 + k2] = name[k2];
		central.push(cd);
		offset += local.length + data.length;
	}
	var cdBytes = concatAll(central);
	var eocd = alloc(22);
	put32(eocd, 0, 0x06054b50);
	put16(eocd, 4, 0);
	put16(eocd, 6, 0);
	put16(eocd, 8, entries.length);
	put16(eocd, 10, entries.length);
	put32(eocd, 12, cdBytes.length);
	put32(eocd, 16, offset);
	put16(eocd, 20, 0);
	return concatAll(locals.concat([cdBytes, eocd]));
}

// ---- zip reader (stored, plus deflate when the browser can inflate) ---

function inflateRaw(bytes, cb) {
	if (typeof DecompressionStream === 'undefined')
		return cb('compressed zip entries need DecompressionStream (try re-zipping with -0)');
	try {
		var ds = new DecompressionStream('deflate-raw');
		var writer = ds.writable.getWriter();
		writer.write(bytes);
		writer.close();
		var reader = ds.readable.getReader();
		var chunks = [];
		(function pump() {
			reader.read().then(function (r) {
				if (r.done) return cb(null, concatAll(chunks));
				chunks.push(new Uint8Array(r.value));
				pump();
			}, function (e) { cb(errstr(e)); });
		})();
	} catch (e) {
		cb(errstr(e));
	}
}

function readU16(b, o) { return b[o] | (b[o + 1] << 8); }
function readU32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

/** -> cb(err, [{name, data, size}]) */
function readZip(u8, cb) {
	if (u8.length < 22) return cb('not a zip archive');
	// end-of-central-directory: scan back over the (possibly empty) comment
	var eocd = -1;
	var stop = Math.max(0, u8.length - 65557);
	for (var i = u8.length - 22; i >= stop; i--) {
		if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) {
			eocd = i;
			break;
		}
	}
	if (eocd < 0) return cb('not a zip archive (no end-of-central-directory)');
	var count = readU16(u8, eocd + 10);
	var cdOff = readU32(u8, eocd + 16);

	var entries = [], off = cdOff;
	for (var n = 0; n < count; n++) {
		if (readU32(u8, off) !== 0x02014b50) return cb('corrupt zip: bad central directory');
		var method = readU16(u8, off + 10);
		var usize = readU32(u8, off + 24);
		var nameLen = readU16(u8, off + 28);
		var extraLen = readU16(u8, off + 30);
		var commentLen = readU16(u8, off + 32);
		var localOff = readU32(u8, off + 42);
		var name = utf8Decode(u8, off + 46, off + 46 + nameLen);
		off += 46 + nameLen + extraLen + commentLen;
		if (readU32(u8, localOff) !== 0x04034b50) return cb('corrupt zip: bad local header');
		var lName = readU16(u8, localOff + 26);
		var lExtra = readU16(u8, localOff + 28);
		var start = localOff + 30 + lName + lExtra;
		var csize = readU32(u8, localOff + 18);
		entries.push({ name: name, method: method, data: u8.subarray ? u8.subarray(start, start + csize)
			: u8.slice(start, start + csize), usize: usize });
	}
	cb(null, entries);
}

// ---- what belongs in a snapshot --------------------------------------

// The read-only image is rebuilt on every load, so backing it up would
// only bloat the file (and restoring into it would shadow base updates).
var BASE = {
	'/bin': 1, '/sbin': 1, '/lib': 1, '/lib64': 1, '/boot': 1,
	'/usr/bin': 1, '/usr/sbin': 1, '/usr/lib': 1, '/usr/lib64': 1,
	'/usr/share': 1, '/usr/include': 1, '/node_modules': 1, '/opt': 1,
	'/proc': 1, '/dev': 1, '/sys': 1
};
var SKIP_FILES = { '/etc/dsix-caps': 1,   // describes the page, not the system
	'/index.json': 1 };      // generated file index of the base image

function excluded(path, includeTmp) {
	if (BASE[path]) return true;
	if (SKIP_FILES[path]) return true;
	if (!includeTmp && (path === '/tmp' || path.indexOf('/tmp/') === 0)) return true;
	if (path === '/usr')
		return false;                       // descend to find /usr/local
	if (path.indexOf('/usr/') === 0 && path !== '/usr/local' && path.indexOf('/usr/local/') !== 0)
		return true;
	return false;
}

/** Walk the live tree, depth first.  -> cb(err, {files, dirs}) */
function collect(includeTmp, cb) {
	var files = [], dirs = [];

	function walk(dir, done) {
		fs.readdir(dir, function (e, names) {
			if (e) return done(null);
			names = (names || []).filter(function (n) {
				return n !== '.' && n !== '..' && n !== '.deletedFiles.log';
			}).sort();
			var i = 0;
			(function step() {
				if (i >= names.length) return done(null);
				var name = names[i++];
				var full = (dir === '/' ? '' : dir) + '/' + name;
				if (excluded(full, includeTmp)) return step();
				fs.stat(full, function (e2, st) {
					if (e2) return step();
					if (st.isDirectory()) {
						dirs.push(full);
						return walk(full, step);
					}
					readBytes(full, function (e3, bytes) {
						if (!e3) files.push({ path: full, data: bytes });
						step();
					});
				});
			})();
		});
	}

	walk('/', function (e) {
		if (e) return cb(e);
		cb(null, { files: files, dirs: dirs });
	});
}

// ---- commands --------------------------------------------------------

function timestamp() {
	var d = new Date();
	function two(n) { return (n < 10 ? '0' : '') + n; }
	return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' +
		two(d.getHours()) + two(d.getMinutes());
}

function releaseString(cb) {
	fs.readFile('/etc/dsix-release', 'utf8', function (e, text) {
		if (e) return cb('unknown');
		var m = /RELEASE=(.*)/.exec(String(text));
		cb(m ? m[1].trim() : 'unknown');
	});
}

function parseArgs(argv, known) {
	var opts = {}, args = [];
	for (var i = 0; i < argv.length; i++) {
		var a = argv[i];
		if (a === '--') { args = args.concat(argv.slice(i + 1)); break; }
		if (a.charAt(0) === '-') {
			if (!known[a]) die('unknown option ' + a);
			opts[known[a]] = true;
		} else {
			args.push(a);
		}
	}
	return { opts: opts, args: args };
}

function cmdBackup(argv) {
	var p = parseArgs(argv, { '--all': 'all', '-a': 'all' });
	var dest = p.args[0] || ('dsix-backup-' + timestamp() + '.zip');
	if (p.args.length > 1) die('backup: one output file at a time');
	dest = absPath(dest);

	out('scanning…\n');
	collect(!!p.opts.all, function (e, tree) {
		if (e) return die('cannot walk the filesystem: ' + e);
		releaseString(function (release) {
			var entries = [], files = [], total = 0;
			for (var i = 0; i < tree.files.length; i++) {
				var f = tree.files[i];
				var sum = sha256(f.data);
				files.push({ path: f.path, size: f.data.length, sha256: sum });
				entries.push({ name: 'files' + f.path, data: f.data });
				total += f.data.length;
			}
			var manifest = {
				format: FORMAT,
				version: VERSION,
				created: new Date().toISOString(),
				release: release,
				host: 'browsix',
				includesTmp: !!p.opts.all,
				dirs: tree.dirs,
				files: files,
				totalSize: total
			};
			entries.unshift({
				name: SNAPSHOT,
				data: new Uint8Array(utf8Encode(JSON.stringify(manifest, null, 1) + '\n'))
			});
			var zip = makeZip(entries);
			writeBytes(dest, zip, function (e2) {
				if (e2) return die('cannot write ' + dest + ': ' + errstr(e2));
				out('backed up ' + files.length + ' files (' + fmtSize(total) + ') from ' + release + '\n');
				out('  ' + dest + ' (' + fmtSize(zip.length) + ')\n');
				out('  下载：在文件树里点这个文件，预览栏右上角的 ⭳\n');
				process.exit(0);
			});
		});
	});
}

function cmdList(argv) {
	var file = argv[0];
	if (!file) die('list: a .zip file is required');
	readBytes(absPath(file), function (e, bytes) {
		if (e) return die('cannot read ' + file);
		readZip(bytes, function (e2, entries) {
			if (e2) return die(file + ': ' + e2);
			var manifest = null;
			for (var i = 0; i < entries.length; i++) {
				if (entries[i].name === SNAPSHOT) {
					try { manifest = JSON.parse(utf8Decode(entries[i].data, 0, entries[i].data.length)); }
					catch (e3) { return die(file + ': snapshot.json is not JSON'); }
				}
			}
			if (!manifest || manifest.format !== FORMAT)
				die(file + ': not a DSIX snapshot');
			out('snapshot   ' + manifest.created + '\n');
			out('release    ' + manifest.release + '\n');
			out('files      ' + manifest.files.length + ' (' + fmtSize(manifest.totalSize) + ')\n');
			out('archive    ' + fmtSize(bytes.length) + '\n');
			out('tmp        ' + (manifest.includesTmp ? 'included' : 'not included') + '\n');
			var show = manifest.files.slice(0, 40);
			out('\n');
			for (var k = 0; k < show.length; k++) {
				var f = show[k];
				out('  ' + pad(fmtSize(f.size), 9) + ' ' + f.path + '\n');
			}
			if (manifest.files.length > show.length)
				out('  … and ' + (manifest.files.length - show.length) + ' more\n');
			process.exit(0);
		});
	});
}

function cmdRestore(argv) {
	var p = parseArgs(argv, { '--dry-run': 'dry', '-n': 'dry' });
	var file = p.args[0];
	if (!file) die('restore: a .zip file is required');
	readBytes(absPath(file), function (e, bytes) {
		if (e) return die('cannot read ' + file);
		readZip(bytes, function (e2, entries) {
			if (e2) return die(file + ': ' + e2);
			var manifest = null;
			for (var i = 0; i < entries.length; i++) {
				if (entries[i].name === SNAPSHOT) {
					try { manifest = JSON.parse(utf8Decode(entries[i].data, 0, entries[i].data.length)); }
					catch (e3) { return die(file + ': snapshot.json is not JSON'); }
				}
			}
			if (!manifest || manifest.format !== FORMAT)
				die(file + ': not a DSIX snapshot');
			if (manifest.version > VERSION)
				die(file + ': snapshot version ' + manifest.version + ' is newer than this system');

			// check every file before touching the filesystem: a snapshot
			// that cannot be fully applied must not be half-applied
			var byName = {};
			for (var k = 0; k < entries.length; k++) byName[entries[k].name] = entries[k];
			var plan = [], bad = 0;
			for (var m = 0; m < manifest.files.length; m++) {
				var f = manifest.files[m];
				var zipName = 'files' + f.path;
				var ent = byName[zipName];
				if (!ent) { errout('missing in archive: ' + f.path + '\n'); bad++; continue; }
				if (f.path.charAt(0) !== '/' || f.path.indexOf('..') >= 0) {
					errout('unsafe path: ' + f.path + '\n'); bad++; continue;
				}
				if (excluded(f.path, true)) {
					errout('refusing to write into the read-only image: ' + f.path + '\n');
					bad++; continue;
				}
				plan.push({ path: f.path, ent: ent, sha: f.sha256, size: f.size });
			}
			if (bad) die(bad + ' file(s) cannot be restored; nothing was changed');
			restoreAll(plan, manifest, p.opts);
		});
	});

	function restoreAll(plan, manifest, opts) {
		var i = 0, written = 0, bytesWritten = 0;
		out((opts.dry ? 'would restore ' : 'restoring ') + plan.length + ' files from ' +
			manifest.created + '…\n');
		(function next() {
			if (i >= plan.length) return finish();
			var item = plan[i++];
			decodeEntry(item, function (e2, data) {
				if (e2) return die(item.path + ': ' + e2);
				if (item.sha && sha256(data) !== item.sha)
					return die(item.path + ': checksum mismatch (snapshot is damaged)');
				if (data.length !== item.size)
					return die(item.path + ': size mismatch (' + data.length + ' != ' + item.size + ')');
				if (opts.dry) {
					out('  ' + pad(fmtSize(data.length), 9) + ' ' + item.path + '\n');
					written++;
					return next();
				}
				mkdirp(dirname(item.path), function () {
					writeBytes(item.path, data, function (e3) {
						if (e3) return die(item.path + ': ' + errstr(e3));
						written++;
						bytesWritten += data.length;
						next();
					});
				});
			});
		})();

		function decodeEntry(item, cb) {
			if (item.ent.method === 0) return cb(null, item.ent.data);
			if (item.ent.method === 8) return inflateRaw(item.ent.data, cb);
			cb('unsupported compression method ' + item.ent.method);
		}

		function finish() {
			if (opts.dry) {
				out('dry run: nothing was changed\n');
				return process.exit(0);
			}
			// empty directories are part of the state too
			var d = 0, dirs = manifest.dirs || [];
			(function mkdirNext() {
				if (d >= dirs.length) return report();
				var dir = dirs[d++];
				if (excluded(dir, true)) return mkdirNext();
				mkdirp(dir, function () { mkdirNext(); });
			})();

			function report() {
				out('restored ' + written + ' files (' + fmtSize(bytesWritten) + ')\n');
				out('刷新页面可让文件树与包列表一起更新；正在运行的程序不受影响。\n');
				process.exit(0);
			}
		}
	}
}

function usage() {
	out(
'usage: dsixbackup [FILE.zip]        write a snapshot of your files and packages\n' +
'       dsixbackup list FILE.zip     show what a snapshot contains\n' +
'       dsixbackup restore FILE.zip  put it back (--dry-run to preview)\n' +
'\n' +
'Included: /home, /root, /etc, /var, /usr/local (installed packages) and\n' +
'anything else you wrote.  Not included: the read-only image (/bin,\n' +
'/usr/bin, /usr/share, …), /proc, /dev, and /tmp (use --all for /tmp).\n' +
'The file is a plain ZIP (stored entries) with snapshot.json + files/.\n');
}

// ---- main ------------------------------------------------------------

var argv = process.argv.slice(2);
var cmd = argv[0];
if (cmd === '-h' || cmd === '--help' || cmd === 'help') {
	usage();
	process.exit(0);
}
if (cmd === 'list') {
	cmdList(argv.slice(1));
} else if (cmd === 'restore') {
	cmdRestore(argv.slice(1));
} else {
	cmdBackup(argv);
}
