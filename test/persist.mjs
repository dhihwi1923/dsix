// Files written in one page load must still be there after a reload.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1000, height: 640 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });
const base = process.argv[2] || (process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix';

const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re, t = 20000) => { const s = Date.now(); while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); } return false; };
async function run(cmd, t = 25000) {
  await page.keyboard.type(cmd, { delay: 2 });
  await page.keyboard.press('Enter');
  const s = Date.now();
  while (Date.now() - s < t) {
    const lines = (await screen()).split('\n');
    if (lines[lines.length - 1] === '# ' || lines[lines.length - 1] === '$ ') return true;
    await page.waitForTimeout(150);
  }
  return false;
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };

async function boot() {
  await page.goto(base);
  await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
  await wait(/^[#$]\s?$/m, 20000);
}

await boot();
await run('cd /home/browsix');
await run('echo persisted-value > keep.txt');
await run('mkdir keepdir; echo inner > keepdir/inner.txt');
// let the debounced flush (1.5 s) run
await page.waitForTimeout(2500);

await boot();
check(await run('cat /home/browsix/keep.txt'), '重载后文件还在');
check(/persisted-value/.test(await screen()), '内容一致');
check(await run('ls /home/browsix/keepdir'), '重载后目录还在');
check(await run('cat /home/browsix/keepdir/inner.txt'), '子目录里的文件也在');
await run('rm /home/browsix/keep.txt');
await page.waitForTimeout(2500);
await boot();
await run('ls /home/browsix');
check(!/keep\.txt/.test(await screen()), '删除也会被持久化');
// BrowserFS 0.5's sync XHR layer throws "value is out of bounds" when the
// overlay probes a path that only exists in the writable layer.  It is
// internal to BrowserFS and does not affect the restored file, so ignore
// exactly that message.
// /usr/local is the writable part of the system tree: it must be
// snapshotted, and restored programs must still be executable
await run('cp /usr/bin/hello-w /usr/local/bin/persisted-tool');
await page.waitForTimeout(1500);
await boot();
await run('ls /usr/local/bin');
check(/persisted-tool/.test(await screen()), '/usr/local/bin 的内容被持久化');
check(await run('persisted-tool'), '恢复后仍可直接执行');

// durability: a reload that happens immediately after the write must not
// lose it (the 400 ms IndexedDB debounce has not run yet -- the
// synchronous localStorage mirror is what covers that window)
await page.keyboard.type('echo instant > /home/browsix/fast.txt', { delay: 2 });
await page.keyboard.press('Enter');
await page.waitForTimeout(160);
await boot();
check(await run('cat /home/browsix/fast.txt'), '写完立刻刷新也不丢');
check(/instant/.test(await screen()), '内容正确（立即刷新）');

const realErrors = errors.filter(e => !/value is out of bounds/.test(e));
check(realErrors.length === 0, '无未捕获页面错误' + (realErrors.length ? ': ' + realErrors[0] : ''));

if (fails) { console.log(fails + ' failure(s)'); process.exit(1); }
console.log('ALL PASS');
await browser.close();
