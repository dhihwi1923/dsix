#!/usr/bin/env node
// Build the browser POSIX system:
//   1. bundle the kernel (TypeScript) with esbuild
//   2. assemble the root filesystem under dist/fs
//   3. generate the BrowserFS index.json
//   4. copy the web front-end
//
// Usage: node scripts/build.mjs [--dev]

import { execFileSync } from 'node:child_process';
import { packFs } from './pack-fs.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const pkgSrc = process.env.BROWSIX_PKG || path.join(root, 'vendor/browsix-package');

function log(msg) { console.log('  ' + msg); }
function cp(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}
function cpExec(src, dst) {
  cp(src, dst);
  fs.chmodSync(dst, 0o755);
}

// git identity (used by /proc/version and /etc/browsix-release)
let gitRev = 'unknown', gitTime = 'unknown';
try {
  gitRev = execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD']).toString().trim();
} catch (e) { /* not a git checkout */ }
try {
  gitTime = execFileSync('git', ['-C', root, 'log', '-1', '--format=%cI']).toString().trim();
} catch (e) { /* ignore */ }
const RELEASE = '1.1-armor-' + gitRev;

// ---------------------------------------------------------------- clean
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, 'fs'), { recursive: true });

// ---------------------------------------------------------------- kernel
log('bundling kernel');
const esbuild = path.join(root, 'node_modules/.bin/esbuild');
execFileSync(esbuild, [
  path.join(root, 'src/kernel/kernel.ts'),
  '--bundle',
  '--format=iife',
  '--target=chrome100,firefox100,safari15',
  '--external:webworker-threads',
  '--define:RELEASE=false',
  '--define:__BROWSIX_RELEASE__=' + JSON.stringify(RELEASE),
  '--define:__BROWSIX_RELEASE_TIME__=' + JSON.stringify(gitTime),
  // browserify used to inject these two; esbuild does not
  '--banner:js=var global=globalThis;',
  '--outfile=' + path.join(dist, 'fs/boot/kernel.js'),
  '--log-level=warning',
], { stdio: 'inherit' });
const kernelPath = path.join(dist, 'fs/boot/kernel.js');
log('kernel: ' + (fs.statSync(kernelPath).size / 1024).toFixed(0) + ' KB');

// BrowserFS's sync XHR reader mangles UTF-8 (see scripts/patch-fs.mjs)
execFileSync(process.execPath, [path.join(root, 'scripts/patch-fs.mjs'), kernelPath],
  { stdio: 'inherit' });

// sanity: the bundle must install the Boot() entry point on window.  A
// silent regression here (e.g. a CommonJS file treated as ESM) leaves
// a page that loads but never boots.
const kernelSrc = fs.readFileSync(kernelPath, 'utf8');
if (!kernelSrc.includes('window.Boot = Boot')) {
  console.error('\nERROR: kernel bundle does not define window.Boot');
  console.error('       (a .js file containing `exports.` was probably treated as ESM)');
  process.exit(1);
}

// ---------------------------------------------------------------- userland
log('assembling root filesystem');
const fsRoot = path.join(dist, 'fs');
for (const d of ['bin', 'boot', 'dev', 'etc', 'home/browsix', 'tmp', 'usr/bin',
                 'usr/lib/browsix',
                 'usr/local/bin', 'usr/local/lib', 'usr/local/share',
                 'var/games'])   // the usual place for game score files
  fs.mkdirSync(path.join(fsRoot, d), { recursive: true });

// /bin/sh and /usr/bin/sh: the emscripten dash build.  It needs a
// small binary patch for tty ioctl replies (see patch-dash.mjs).
log('patching dash');
const patchedDash = path.join(dist, '.dash.js');
execFileSync(process.execPath, [
  path.join(root, 'scripts/patch-dash.mjs'),
  path.join(pkgSrc, 'src/dash.js'),
  patchedDash,
], { stdio: 'inherit' });
// A malformed patch must fail the build, not the browser: this
// actually parses the patched script (it caught a missing brace once).
try {
  new Function(fs.readFileSync(patchedDash, 'utf8'));
} catch (e) {
  console.error('\nERROR: patched dash does not parse: ' + e.message);
  process.exit(1);
}

cpExec(patchedDash, path.join(fsRoot, 'bin/sh'));
cpExec(patchedDash, path.join(fsRoot, 'usr/bin/sh'));
fs.rmSync(patchedDash);

// /usr/bin/ld: dynamic linker for wasm binaries
if (fs.existsSync(path.join(pkgSrc, 'src/ld.js')))
  cpExec(path.join(pkgSrc, 'src/ld.js'), path.join(fsRoot, 'usr/bin/ld'));

// /usr/bin/node: the browser-node runtime (executes the JS programs below).
// Its Buffer binding has stubs that break any write of a >=4 KiB string,
// so patch them (see patch-node.mjs).
log('patching browser-node');
execFileSync(process.execPath, [
  path.join(root, 'scripts/patch-node.mjs'),
  path.join(pkgSrc, 'lib-dist/lib/browser-node/browser-node.js'),
  path.join(fsRoot, 'usr/bin/node'),
], { stdio: 'inherit' });

// Core utilities are node programs with a shebang.  They were
// written against BrowserFS errors that carried a .message; the
// kernel hands back plain errno numbers, so give every program a
// strerror() and rewrite the bare `err.message` uses.
const ERRNO_HELPER = `
function __errmsg(e) {
  if (e && e.message) return e.message;
  var n = (typeof e === 'number') ? -e : (e && e.errno ? -e.errno : 0);
  var m = {2:'No such file or directory',3:'No such process',9:'Bad file descriptor',
    13:'Permission denied',17:'File exists',20:'Not a directory',21:'Is a directory',
    22:'Invalid argument',28:'No space left on device',32:'Broken pipe',
    40:'Too many levels of symbolic links'};
  return m[n] || ('error ' + n);
}
`;

// core utilities: node programs with a shebang
const binDir = path.join(pkgSrc, 'lib/bin');
let nBins = 0;
for (const f of fs.readdirSync(binDir)) {
  if (!f.endsWith('.js') || f.endsWith('.d.ts')) continue;
  const name = f.replace(/\.js$/, '');
  let body = fs.readFileSync(path.join(binDir, f), 'utf8');
  if (body.includes('err.message')) {
    body = body.split('err.message').join('__errmsg(err)');
    body = ERRNO_HELPER + body;
  }
  fs.writeFileSync(path.join(fsRoot, 'usr/bin', name), '#!/usr/bin/env node\n' + body, { mode: 0o755 });
  nBins++;
}
log(nBins + ' utilities');

// our own programs (plain JS, run on browser-node like the rest)
// Nothing is disabled right now; the switch stays so a program can be
// pulled from the image without deleting its source.
const DISABLED_BINS = new Set();
let nExtra = 0;
const srcBin = path.join(root, 'src/bin');
if (fs.existsSync(srcBin)) {
  for (const f of fs.readdirSync(srcBin)) {
    if (!f.endsWith('.js')) continue;
    if (DISABLED_BINS.has(f.replace(/\.js$/, ''))) continue;
    let body = fs.readFileSync(path.join(srcBin, f), 'utf8');
    if (!body.startsWith('#!')) body = '#!/usr/bin/env node\n' + body;
    // local programs shadow the packaged coreutils of the same name
    fs.writeFileSync(path.join(fsRoot, 'usr/bin', f.replace(/\.js$/, '')), body, { mode: 0o755 });
    nExtra++;
  }
}
log(nExtra + ' local programs');

// /usr/lib/browsix: runtime libraries programs can require()
const libSrc = path.join(root, 'src/lib');
const libDst = path.join(fsRoot, 'usr/lib/browsix');
const modDst = path.join(fsRoot, 'node_modules/browsix-fork');
if (fs.existsSync(libSrc)) {
  fs.mkdirSync(libDst, { recursive: true });
  fs.mkdirSync(modDst, { recursive: true });
  for (const f of fs.readdirSync(libSrc)) {
    if (!f.endsWith('.js')) continue;
    fs.copyFileSync(path.join(libSrc, f), path.join(libDst, f));
    // also expose it as a module browser-node can resolve by name:
    // require('browsix-fork')
    fs.copyFileSync(path.join(libSrc, f), path.join(modDst, 'index.js'));
  }
  fs.writeFileSync(path.join(modDst, 'package.json'),
    JSON.stringify({ name: 'browsix-fork', version: '1.0.0', main: 'index.js' }, null, 2) + '\n');
}

// /bin/login as well: the console runs it before any shell exists, and
// that is where a Unix puts it
const loginSrc = path.join(fsRoot, 'usr/bin/login');
if (fs.existsSync(loginSrc))
  cpExec(loginSrc, path.join(fsRoot, 'bin/login'));

// C programs: compiled with Emscripten into wasm2js JS and linked with
// the Browsix host layer (see scripts/build-c.mjs).  Skipped when no
// emscripten is installed.
const { buildCPrograms } = await import('./build-c.mjs');
const nC = buildCPrograms(path.join(fsRoot, 'usr/bin'), log);
if (nC) log(nC + ' C programs');

// The same sources as real WebAssembly (WASI imports), hosted by
// src/runtime/wasm-host.js.  Installed as <name>-w.
const { buildWasmPrograms } = await import('./build-wasm.mjs');
const nW = buildWasmPrograms(path.join(fsRoot, 'usr/bin'), log);
if (nW) log(nW + ' wasm programs');

// a few files that make the system feel less empty
fs.writeFileSync(path.join(fsRoot, 'etc/motd'),
  '\n' +
  '欢迎来到DSIX（1.1 Armor）！\n' +
  '该项目基于Browsix，让一个完整的posix兼容环境运行在浏览器中！\n' +
  '悲伤的是，Toy并不支持CORS，因此暂时不能运行编译为wasm的程序。\n' +
  '游戏与 bsd-games 是可安装的软件包：从站点 /pkg/ 下载 .dpk，拖进终端后 dsixpm install。\n' +
  '想要体验完整系统者，我会尽快部署。\n' +
  'Bug报告与详细说明：github.com/dhihwi1923/browsix-reborn\n' +
  '全程使用Deepseek V4.1 Flash开发。\n' +
  'Enjoy it!\n\n');
fs.writeFileSync(path.join(fsRoot, 'etc/hostname'), 'browsix\n');
// login shells read $ENV: this is how the console lands in the account's
// home directory instead of /.  The variable is unset right after the cd
// so a nested `sh` does not jump there too.
fs.writeFileSync(path.join(fsRoot, 'etc/profile'),
  '# sourced by interactive dash shells (via $ENV)\n' +
  'if [ -n "$DSIX_LOGIN_HOME" ]; then\n' +
  '\tcd "$DSIX_LOGIN_HOME" 2>/dev/null\n' +
  '\tunset DSIX_LOGIN_HOME\n' +
  'fi\n');
// every account needs somewhere to land
for (const home of ['root', 'home/browsix']) {
  const dir = path.join(fsRoot, home);
  if (!fs.existsSync(dir))
    fs.mkdirSync(dir, { recursive: true });
}
// git identity, so `uname -r/-v` name the revision this image was built
// from
fs.writeFileSync(path.join(fsRoot, 'etc/dsix-release'),
  'SYSNAME=DSIX\n' +
  'NODENAME=browsix\n' +
  'RELEASE=' + RELEASE + '\n' +
  'VERSION=' + gitTime + '\n' +
  'MACHINE=wasm/js\n' +
  'OS=DSIX\n' +
  'CODENAME=Armor\n');
log('release: ' + RELEASE);
// no password for root by default: `su` works out of the box, `passwd`
// sets one
fs.writeFileSync(path.join(fsRoot, 'etc/shadow'), 'root:\nbrowsix:\n');
fs.writeFileSync(path.join(fsRoot, 'etc/passwd'),
  'root:x:0:0:root:/root:/bin/sh\nbrowsix:x:1000:1000:DSIX:/home/browsix:/bin/sh\n');

// ---------------------------------------------------------------- index.json
log('indexing filesystem');
const index = {};
function walk(dir, node) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.') || ent.name === 'index.json') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      node[ent.name] = {};
      walk(full, node[ent.name]);
    } else {
      node[ent.name] = null;
    }
  }
}
walk(fsRoot, index);
fs.writeFileSync(path.join(fsRoot, 'index.json'), JSON.stringify(index));

// ---------------------------------------------------------------- web
log('copying web front-end');
for (const f of fs.readdirSync(path.join(root, 'web'))) {
  fs.cpSync(path.join(root, 'web', f), path.join(dist, f), { recursive: true });
}

// MicroPython, when its source tree and a toolchain are available.  It
// installs itself into dist/fs/usr/bin, so it must run before the pack.
if (fs.existsSync(path.join(root, 'upstream/micropython'))) {
  try {
    execFileSync(process.execPath, [path.join(root, 'scripts/build-micropython.mjs'), '--no-pack'],
      { stdio: 'inherit' });
  } catch (e) {
    log('micropython skipped: ' + (e && e.message ? e.message.split('\n')[0] : e));
  }
}

// GNU nano, same deal: only when upstream/ and a wasi-sdk are around.
if (fs.existsSync(path.join(root, 'upstream/nano-8.7.1')) &&
    fs.existsSync(path.join(root, 'upstream/ncurses'))) {
  try {
    execFileSync(process.execPath, [path.join(root, 'scripts/build-nano.mjs'), '--no-pack'],
      { stdio: 'inherit' });
  } catch (e) {
    log('nano skipped: ' + (e && e.message ? e.message.split('\n')[0] : e));
  }
}

// GNU less (and `more`, which is less under a different argv[0]): an
// autotools port, so it gets its own script.
if (fs.existsSync(path.join(root, 'upstream/less-668/configure'))) {
  try {
    const { buildLess } = await import('./build-less.mjs');
    buildLess(path.join(fsRoot, 'usr/bin'), { noPack: true });
  } catch (e) {
    log('less skipped: ' + (e && e.message ? e.message.split('\n')[0] : e));
  }
}

// The arcade programs (2048, cmatrix): real wasm, linked against the
// same ncurses as nano.  Sources come from scripts/fetch-games.mjs.
// Tetris comes from bsd-games instead (scripts/build-bsdgames.mjs).
//
// They were hidden for a while: on a real keyboard nothing responded.
// The cause was the window, not the programs -- an 800x600 browser left
// the terminal 70x22, tetris needs 40x23 and exits with "the screen is
// too small", and the arrow keys then go to the shell.  web/terminal.js
// now runs a compact mode on small screens (12px font, no file tree,
// slimmer toolbar), which gives 82x27 there.
const INSTALL_GAMES = true;
if (INSTALL_GAMES) {
  try {
    const { buildGames } = await import('./build-games.mjs');
    const nGames = buildGames(path.join(fsRoot, 'usr/bin'), log);
    if (nGames) log(nGames + ' games');
  } catch (e) {
    log('games skipped: ' + (e && e.message ? e.message.split('\n')[0] : e));
  }
} else {
  log('games hidden (INSTALL_GAMES = false)');
}

// bsd-games: the classics that need neither data files nor fork(2)
// (see scripts/build-bsdgames.mjs for the list and the reasons).
try {
  const { buildBsdgames } = await import('./build-bsdgames.mjs');
  const nBsd = buildBsdgames(path.join(fsRoot, 'usr/bin'), log);
  if (nBsd) log(nBsd + ' bsd-games');
} catch (e) {
  log('bsd-games skipped: ' + (e && e.message ? e.message.split('\n')[0] : e));
}

// Rogue 5.4.4 (the non-free half of bsd-games 2.17), built from
// upstream/rogue -- see scripts/fetch-rogue.mjs and docs/ROGUE.md.
try {
  const { buildRogue } = await import('./build-rogue.mjs');
  const nRogue = buildRogue(path.join(fsRoot, 'usr/bin'), log);
  if (nRogue) log('rogue');
} catch (e) {
  log('rogue skipped: ' + (e && e.message ? e.message.split('\n')[0] : e));
}

// sysbench's cpu test (vendor/sysbench): a benchmark needs to be the same
// program everywhere, so this is the actual sysbench loop, compiled with
// -O2, and it ships as a package like the games do.
try {
  const { buildSysbench } = await import('./build-sysbench.mjs');
  const nSb = buildSysbench(path.join(fsRoot, 'usr/bin'), log);
  if (nSb) log('sysbench');
} catch (e) {
  log('sysbench skipped: ' + (e && e.message ? e.message.split('\n')[0] : e));
}

// The games are built into the image above, then packed into .dpk files
// and taken back out of it: they are the first real users of dsixpm.
// dist/pkg/ is a plain download directory -- no server, no index service.
try {
  const { buildPackages } = await import('./build-dpk.mjs');
  const built = buildPackages(fsRoot, path.join(dist, 'pkg'), log, { version: RELEASE });
  log(built.length + ' packages in dist/pkg');
} catch (e) {
  log('packages skipped: ' + (e && e.message ? e.message.split('\n')[0] : e));
}

// pack the image for the front-end: one .data file, no extensionless
// files in the upload, and no per-file XHR
const packed = packFs(dist);
if (packed)
  log('packed fs.data (' + packed.entries + ' entries, ' + (packed.size / 1024 / 1024).toFixed(1) + ' MB)');

// the upload artifact (dist-toy/ + toy.zip) so a build is always ready to ship
try {
  execFileSync(process.execPath, [path.join(root, 'scripts/pack-toy.mjs')], { stdio: 'inherit' });
} catch (e) {
  log('pack-toy skipped: ' + (e && e.message ? e.message.split('\n')[0] : e));
}

const total = execFileSync('du', ['-sh', dist]).toString().split('\t')[0].trim();
log('done → dist/ (' + total + ')');
