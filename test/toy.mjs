// The upload artifact: dist-toy/ served under /toy/<slug>/ by a plain static
// server (no COOP/COEP), which is what the platform does.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('dist-toy');
if (!fs.existsSync(path.join(root, 'index.html'))) {
  console.log('FAIL dist-toy/ missing — run `node scripts/pack-toy.mjs`');
  process.exit(1);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.data': 'application/octet-stream', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p.replace(/^\/toy\/demo/, ''));
  if (!f.startsWith(root) || !fs.existsSync(f) || !fs.statSync(f).isFile())
    return res.writeHead(404).end('not found');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(8120, '127.0.0.1', r));

let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };

const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1000, height: 700 } });
await p.goto('http://127.0.0.1:8120/toy/demo/index.html');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
await p.waitForTimeout(2500);

const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re, t = 15000) => { const s = Date.now(); while (Date.now() - s < t) { if (re.test(await screen())) return true; await p.waitForTimeout(120); } return false; };

check(await p.evaluate(() => {
  const l = document.getElementById('landing');
  return !!l && getComputedStyle(l).display !== 'none';
}), '落地页在沙箱里显示');
// a visitor clicks "enter the terminal"
await p.click('#enter');
await p.waitForTimeout(600);
check(await wait(/browsix login:/, 20000), '子路径下能启动到登录提示符');
check(await p.evaluate(() => typeof SharedArrayBuffer === 'undefined'), '没有 COOP/COEP 时确实没有 SharedArrayBuffer');

await p.keyboard.type('browsix', { delay: 40 }); await p.keyboard.press('Enter');
check(await wait(/^\$ $/m, 15000), '沙箱里能进 shell');

await p.keyboard.type('echo hi | wc -l', { delay: 10 }); await p.keyboard.press('Enter');
const piped = await wait(/^\s*1\s*$/m, 12000);
if (!piped) console.log('  screen:', JSON.stringify((await screen()).split('\n').slice(-4)));
check(piped, '管道可用');

await p.keyboard.type('caps', { delay: 10 }); await p.keyboard.press('Enter');
check(await wait(/SharedArrayBuffer\s+no/, 8000), 'caps 报告沙箱模式');

// serial console tab
check(await p.evaluate(() => !!document.getElementById('btn-serial')), '工具栏有串口日志按钮');
check(await p.evaluate(() => document.getElementById('tabs').getClientRects().length === 0),
  '单控制台时不显示标签栏');
check(await p.evaluate(() => {
  const add = document.getElementById('tab-add');
  const tabs = document.querySelectorAll('#tabs .tab[data-tab^="c"]');
  const closes = document.querySelectorAll('#tabs .close');
  return tabs.length === 1 && closes.length === 0 && (!add || add.style.display === 'none');
}), '多控制台默认隐藏（没有 + 和 ×）');
await p.keyboard.type('head -3 /dev/ttyS0', { delay: 5 }); await p.keyboard.press('Enter');
check(await wait(/DSIX kernel .* booting/, 8000), '沙箱里能读 /dev/ttyS0');
await p.click('#btn-serial');
await p.waitForTimeout(900);
const serialText = await p.evaluate(() => {
  const b = window.__serialTerm.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  return L.join('\n');
});
check(/DSIX kernel .* booting/.test(serialText), '串口按钮显示内核日志');
await p.click('#btn-serial');
await p.waitForTimeout(500);

// the package manager itself is a JS tool: it runs in the sandbox too,
// and the package download link must be hidden where /pkg/ does not exist
await p.keyboard.type('dsixpm list', { delay: 10 }); await p.keyboard.press('Enter');
check(await wait(/no packages installed/, 8000), '沙箱里 dsixpm 可用');
check(await p.evaluate(() => {
  const el = document.getElementById('pkg-line');
  return !el || getComputedStyle(el).display === 'none';
}), '沙箱里隐藏软件包下载链接');

await p.keyboard.type('hello-w', { delay: 10 }); await p.keyboard.press('Enter');
await p.waitForTimeout(2500);
check(/SharedArrayBuffer/.test(await screen()) || !/Hangup/.test(await screen()),
  'wasm 程序失败时给出解释而不是静默挂掉');

// "下次不显示" checkbox: remembered, and ?landing=1 brings the page back.
// Fresh context so localStorage starts empty.
const URL0 = 'http://127.0.0.1:8120/toy/demo/index.html';
const ctx2 = await b.newContext();
const p2 = await ctx2.newPage();
const shown = () => p2.evaluate(() => {
  const l = document.getElementById('landing');
  return !!l && getComputedStyle(l).display !== 'none';
});
await p2.goto(URL0);
await p2.waitForTimeout(500);
await p2.click('#landing-never');
await p2.click('#enter');
await p2.waitForTimeout(300);
check(await p2.evaluate(() => localStorage.getItem('browsix.landing.skip') === '1'), '勾选「下次不显示」后记住选择');
await p2.goto(URL0);
await p2.waitForTimeout(500);
check(!(await shown()), '再次访问直接进终端');
await p2.click('#btn-about');
await p2.waitForTimeout(200);
check(await shown(), '工具栏「关于」能再打开介绍页');
await p2.goto(URL0 + '?landing=1');
await p2.waitForTimeout(500);
check(await shown(), '?landing=1 能把介绍页叫回来');
await ctx2.close();



console.log(fails ? fails + ' failure(s)' : 'ALL PASS');
await b.close();
server.close();
process.exit(fails ? 1 : 0);
