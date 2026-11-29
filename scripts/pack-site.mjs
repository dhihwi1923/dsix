#!/usr/bin/env node
// Assemble the deployable static site: site/ + site.zip.
//
// The page needs five things: index.html, terminal.js, vendor/, one
// kernel bundle and one packed image (fs.data), plus pkg/ for the .dpk
// downloads (a plain static directory, no server logic).  dist/fs/ is the build
// input for fs.data, not something a visitor ever fetches, so it is
// left out -- 10 MB that no request touches.
//
// The site must answer with COOP/COEP or SharedArrayBuffer is gone and
// C/wasm programs stop working, so the bundle ships the two files that
// carry those headers: _headers (Netlify / Cloudflare Pages) and
// nginx.conf (a server block to drop into sites-available).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipDirectory } from './pack-fs.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const out = path.join(root, 'site');

if (!fs.existsSync(path.join(dist, 'fs.data'))) {
	console.error('pack-site: build first (npm run build)');
	process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'fs/boot'), { recursive: true });

function copy(from, to) {
	fs.cpSync(path.join(dist, from), path.join(out, to), { recursive: true });
}

copy('index.html', 'index.html');
copy('terminal.js', 'terminal.js');
if (fs.existsSync(path.join(dist, 'vendor'))) copy('vendor', 'vendor');
copy('fs/boot/kernel.js', 'fs/boot/kernel.js');
copy('fs.data', 'fs.data');
// the package download directory: /pkg/ is a plain static folder
if (fs.existsSync(path.join(dist, 'pkg'))) copy('pkg', 'pkg');

const HEADERS = `/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  Cross-Origin-Resource-Policy: same-origin

/*
  Cache-Control: public, max-age=31536000, immutable
`;
fs.writeFileSync(path.join(out, '_headers'), HEADERS);

const NGINX = `# DSIX -- drop into /etc/nginx/sites-available/ and symlink.
#
# COOP/COEP are what turn on SharedArrayBuffer, and SAB is what lets a
# worker block on a synchronous syscall.  Without the two headers the
# page still boots (sandbox mode) but says so in the banner and cannot
# run any C/wasm program.
server {
	listen 80;
	listen [::]:80;
	server_name br.example.com;          # <- your host name

	root /var/www/br;                    # <- where site/ was copied
	index index.html;
	charset utf-8;

	# no SAB without these two
	add_header Cross-Origin-Opener-Policy same-origin always;
	add_header Cross-Origin-Embedder-Policy require-corp always;
	add_header Cross-Origin-Resource-Policy same-origin always;

	# the image is content-addressed by the build; let clients keep it
	location = /fs.data {
		add_header Cache-Control "public, max-age=3600" always;
		add_header Cross-Origin-Opener-Policy same-origin always;
		add_header Cross-Origin-Embedder-Policy require-corp always;
	}

	location / {
		try_files $uri $uri/ /index.html;
	}
}
`;
// the server block is not a web asset: it goes next to site/, never in it
fs.mkdirSync(path.join(root, 'deploy'), { recursive: true });
fs.writeFileSync(path.join(root, 'deploy/nginx.conf'), NGINX);

const zip = path.join(root, 'site.zip');
fs.writeFileSync(zip, zipDirectory(out));

function dirSize(dir) {
	let n = 0;
	for (const name of fs.readdirSync(dir)) {
		const full = path.join(dir, name);
		const st = fs.statSync(full);
		n += st.isDirectory() ? dirSize(full) : st.size;
	}
	return n;
}

console.log('  site/:    ' + (dirSize(out) / 1024 / 1024).toFixed(1) + ' MB');
console.log('  site.zip: ' + (fs.statSync(zip).size / 1024 / 1024).toFixed(1) + ' MB');
console.log('');
console.log('  nginx:   rsync -av --delete site/ host:/var/www/br/');
console.log('           then deploy/nginx.conf (server_name / root to edit)');
console.log('  Cloudflare Pages / Netlify: upload site/ (_headers is picked up)');
console.log('  GitHub Pages: cannot set the headers, so no SAB -- sandbox mode only');
