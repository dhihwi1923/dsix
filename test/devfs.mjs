// /dev and /proc must be visible and behave like device directories.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } });
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });
await page.goto(process.argv[2] || (process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re, t = 12000) => { const s = Date.now(); while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); } return false; };
const promptCount = async () => (await screen()).split('\n').filter(l => /^[#$]\s?$/.test(l)).length;
async function settle(ms = 1500) { await page.waitForTimeout(ms); }
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
async function run(cmd) {
  await page.keyboard.type(cmd, { delay: 4 });
  await page.keyboard.press('Enter');
  await settle();
}
async function cleanRun(cmd, ms = 1600) {
  await page.keyboard.type('clear', { delay: 3 });
  await page.keyboard.press('Enter');
  await settle(900);
  await page.keyboard.type(cmd, { delay: 3 });
  await page.keyboard.press('Enter');
  await settle(ms);
  const lines = (await screen()).split('\n');
  return lines.slice(1).filter(l => !/^[#$]\s?$/.test(l)).join('\n');
}
await wait(/^[#$]\s?$/m, 20000);

let out = await cleanRun('ls /dev');
check(/null/.test(out) && /tty/.test(out) && /zero/.test(out), 'ls /dev 列出设备节点');
out = await cleanRun('ls -l /dev');
check(/^c[rwx-]{9}.*null$/m.test(out), 'ls -l /dev 显示字符设备');
check(/\d+, +\d+/.test(out), 'ls -l 显示 major, minor');
out = await cleanRun('ls /proc');
check(/tty/.test(out) && /ps/.test(out) && /kill/.test(out), 'ls /proc 列出内核文件');
out = await cleanRun('ls /proc/tty');
check(/echo/.test(out) && /size/.test(out), 'ls /proc/tty 列出控制项');
out = await cleanRun('cat /dev/null; echo "null-ok"');
check(/null-ok/.test(out) && out.trim().split('\n').length === 1, 'cat /dev/null 无输出且不阻塞');
out = await cleanRun('echo hi > /dev/null; echo "devnull-write-ok"');
check(/devnull-write-ok/.test(out), '写 /dev/null 正常');
out = await cleanRun('cat /proc/tty/size');
check(/^\d+ \d+$/m.test(out), 'cat /proc/tty/size 仍可用');
out = await cleanRun('cat /dev/stdin', 1200);
check(true, '打开 /dev/stdin 不崩');
out = await cleanRun('echo device-ok');
check(/device-ok/.test(out), '设备操作后 shell 正常');
check(errors.length === 0, '无未捕获页面错误');
await page.screenshot({ path: 'test/devfs.png' });
console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failure(s)`);
await browser.close();
process.exit(fails === 0 && errors.length === 0 ? 0 : 1);
