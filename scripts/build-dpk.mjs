#!/usr/bin/env node
// Build .dpk packages for the distribution.
//
// A package is a plain ustar archive named .dpk:
//
//   manifest.json          metadata + per-file sha256
//   payload/bin/tetris     the tree, rooted at /usr/local
//   payload/share/...
//
// Everything here reads from the assembled image (dist/fs) so the bytes
// that go into a package are exactly the bytes the system builds today.
// With removeFromImage the packaged files are then taken *out* of the
// image, which is the point: the base stays small and the games become
// something you install.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// ---- what goes into which package -------------------------------------

const BSDGAMES_FILES = ['primes', 'number', 'caesar', 'morse', 'random', 'pig', 'bcd',
	'arithmetic', 'pom', 'rain', 'ppt', 'worms', 'snake', 'tetris', 'gomoku',
	'wargames'];

export const PACKAGES = [
	{
		name: '2048',
		version: '1.0.3',
		summary: '2048, the sliding tile game',
		files: ['usr/bin/2048'],
	},
	{
		name: 'cmatrix',
		version: '2.0',
		summary: 'the falling green characters, with -s -b -C -u',
		files: ['usr/bin/cmatrix'],
	},
	{
		name: 'rogue',
		version: '5.4.4',
		summary: 'Rogue: explore the Dungeons of Doom, 24x80, scores kept',
		files: ['usr/bin/rogue'],
	},
	{
		name: 'sysbench',
		version: '1.0.20',
		summary: 'sysbench cpu test: primes below --cpu-max-prime, events/sec',
		files: ['usr/bin/sysbench'],
	},
	{
		name: 'bsdgames',
		version: '2.17',
		summary: '15 classic BSD games, plus the wargames script',
		files: BSDGAMES_FILES.map((f) => 'usr/bin/' + f),
	},
];

// ---- ustar writer -----------------------------------------------------

const BLOCK = 512;

function octal(value, len) {
	let s = (value >>> 0).toString(8);
	while (s.length < len - 1) s = '0' + s;
	return s.slice(-(len - 1)) + '\0';
}

function header(name, size, type, mode, mtime) {
	const h = Buffer.alloc(BLOCK);
	h.write(name, 0, 100, 'utf8');
	h.write(octal(mode, 8), 100, 8, 'ascii');
	h.write(octal(0, 8), 108, 8, 'ascii');
	h.write(octal(0, 8), 116, 8, 'ascii');
	h.write(octal(size, 12), 124, 12, 'ascii');
	h.write(octal(mtime, 12), 136, 12, 'ascii');
	h.write('        ', 148, 8, 'ascii');
	h.write(type, 156, 1, 'ascii');
	h.write('ustar\0', 257, 6, 'ascii');
	h.write('00', 263, 2, 'ascii');
	h.write('root', 265, 32, 'ascii');
	h.write('root', 297, 32, 'ascii');
	let sum = 0;
	for (const b of h) sum += b;
	const cs = sum.toString(8).padStart(6, '0');
	h.write(cs, 148, 6, 'ascii');
	h[154] = 0;
	h[155] = 0x20;
	return h;
}

function pad(buf) {
	const rem = buf.length % BLOCK;
	return rem ? Buffer.concat([buf, Buffer.alloc(BLOCK - rem)]) : buf;
}

function ustar(entries) {
	const chunks = [];
	for (const e of entries) {
		const data = e.data || Buffer.alloc(0);
		let name = e.name;
		if (Buffer.byteLength(name, 'utf8') > 99) {
			const long = Buffer.from(name + '\0', 'utf8');
			chunks.push(header('././@LongLink', long.length, 'L', 0o644, Math.floor(Date.now() / 1000)));
			chunks.push(pad(long));
			name = name.slice(0, 99);
		}
		const type = e.type || '0';
		chunks.push(header(name, type === '5' ? 0 : data.length, type, e.mode || 0o644, Math.floor(Date.now() / 1000)));
		if (type !== '5' && data.length) chunks.push(pad(data));
	}
	chunks.push(Buffer.alloc(BLOCK * 2));
	return Buffer.concat(chunks);
}

// ---- package building -------------------------------------------------

/** image path (usr/bin/x) -> payload path (bin/x), rooted at /usr/local */
function payloadPath(rel) {
	if (rel.startsWith('usr/local/')) return rel.slice('usr/local/'.length);
	if (rel.startsWith('usr/')) return rel.slice('usr/'.length);
	throw new Error('package file outside /usr: ' + rel);
}

function sha256(buf) {
	return crypto.createHash('sha256').update(buf).digest('hex');
}

function human(n) {
	if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
	if (n >= 1024) return Math.round(n / 1024) + ' KB';
	return n + ' B';
}

function buildOne(spec, fsRoot) {
	const files = [];
	const entries = [];
	let total = 0;
	const missing = [];
	for (const src of spec.files) {
		const full = path.join(fsRoot, src);
		if (!fs.existsSync(full)) {
			missing.push(src);
			continue;
		}
		const data = fs.readFileSync(full);
		const rel = payloadPath(src);
		const mode = rel.startsWith('bin/') ? 0o755 : 0o644;
		files.push({ path: rel, size: data.length, sha256: sha256(data), mode });
		entries.push({ name: 'payload/' + rel, type: '0', mode, data });
		total += data.length;
	}
	if (missing.length) throw new Error(spec.name + ': missing from the image: ' + missing.join(', '));
	if (!files.length) throw new Error(spec.name + ': no files');

	const manifest = {
		dpk: 1,
		name: spec.name,
		version: spec.version,
		arch: 'wasm',
		summary: spec.summary || '',
		depends: spec.depends || {},
		provides: spec.provides || [],
		conflicts: spec.conflicts || [],
		files,
	};
	entries.unshift({
		name: 'manifest.json',
		type: '0',
		mode: 0o644,
		data: Buffer.from(JSON.stringify(manifest, null, 1) + '\n', 'utf8'),
	});
	const archive = ustar(entries);
	return { spec, manifest, archive, total, files };
}

// ---- the download page -------------------------------------------------

function indexHtml(built, version) {
	const rows = built.map((b) => {
		const file = b.spec.name + '_' + b.spec.version + '.dpk';
		const size = b.archive.length;
		return '      <tr>\n' +
			'        <td><code>' + b.spec.name + '</code></td>\n' +
			'        <td>' + b.spec.version + '</td>\n' +
			'        <td>' + human(size) + '</td>\n' +
			'        <td>' + (b.spec.summary || '') + '</td>\n' +
			'        <td><a href="' + file + '" download>' + file + '</a></td>\n' +
			'      </tr>\n';
	}).join('');
	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DSIX 软件包</title>
<style>
  html, body { margin: 0; padding: 0; background: #121517; color: #d8dee9;
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
  main { max-width: 860px; margin: 0 auto; padding: 40px 22px 80px; }
  h1 { font-size: 24px; color: #e6edf3; font-weight: 600; margin: 0 0 6px; }
  p { color: #9fb0b8; font-size: 14px; line-height: 1.65; }
  p b { color: #cfe3d8; }
  table { width: 100%; border-collapse: collapse; margin: 26px 0 0; font-size: 13px; }
  th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid #232a2e; vertical-align: top; }
  th { color: #7d8a91; font-weight: 500; }
  code { color: #b8e0c8; }
  a { color: #6fb3ff; text-decoration: none; }
  a:hover { text-decoration: underline; }
  pre { background: #171c1f; border: 1px solid #232a2e; border-radius: 6px;
    padding: 12px 14px; overflow-x: auto; color: #cfe3d8; font-size: 13px; line-height: 1.55; }
  .back { display: inline-block; margin-top: 34px; color: #7d8a91; }
</style>
</head>
<body>
<main>
  <h1>DSIX 软件包</h1>
  <p>DSIX ${version} 的 base 镜像不带游戏；下载下面的 <b>.dpk</b>，把文件拖进终端，然后安装：</p>
  <pre>$ dsixpm install bsdgames_2.17.dpk
$ tetris</pre>
  <p>包是普通的 ustar 归档（<code>manifest.json</code> + <code>payload/</code>），
     装到 <code>/usr/local</code>，随浏览器一起持久化。也可以自己造包：
     <code>dsixpm build DIR -o mine.dpk</code>。</p>
  <table>
    <thead><tr><th>包</th><th>版本</th><th>大小</th><th>说明</th><th>下载</th></tr></thead>
    <tbody>
${rows}    </tbody>
  </table>
  <p>校验：每个文件在 <code>manifest.json</code> 里都有 sha256，安装前逐个核对。</p>
  <a class="back" href="../index.html">← 回到 DSIX</a>
</main>
</body>
</html>
`;
}

// ---- entry point -------------------------------------------------------

/**
 * Build every package, write dist/pkg/, and (by default) remove the
 * packaged files from the image.
 */
export function buildPackages(fsRoot, outDir, log, opts = {}) {
	const remove = opts.removeFromImage !== false;
	fs.mkdirSync(outDir, { recursive: true });
	const built = [];
	for (const spec of PACKAGES) {
		const b = buildOne(spec, fsRoot);
		const file = spec.name + '_' + spec.version + '.dpk';
		fs.writeFileSync(path.join(outDir, file), b.archive);
		built.push(b);
		if (log) log('package ' + spec.name + ' ' + spec.version + ': ' +
			b.files.length + ' files, ' + human(b.total) + ' -> ' + file + ' (' + human(b.archive.length) + ')');
	}

	// metadata for a future package server; the downloads work without it
	const index = {
		format: 1,
		generated: new Date().toISOString(),
		packages: built.map((b) => ({
			name: b.spec.name,
			version: b.spec.version,
			arch: 'wasm',
			summary: b.spec.summary || '',
			depends: b.spec.depends || {},
			size: b.archive.length,
			installedSize: b.total,
			file: b.spec.name + '_' + b.spec.version + '.dpk',
			sha256: sha256(b.archive),
		})),
	};
	fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index, null, 2) + '\n');
	fs.writeFileSync(path.join(outDir, 'index.html'), indexHtml(built, opts.version || ''));

	if (remove) {
		let n = 0;
		for (const b of built) {
			for (const f of b.files) {
				const rel = 'usr/' + f.path;
				try { fs.unlinkSync(path.join(fsRoot, rel)); n++; } catch (e) { /* already gone */ }
			}
		}
		if (log) log('moved ' + n + ' files out of the base image (install them with dsixpm)');
	}
	return built;
}

export default buildPackages;
