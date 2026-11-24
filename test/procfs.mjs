// /proc emulation: static info, per-process directories and /proc/self.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1180, height: 720 } });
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
const wait = async (re, t = 15000) => { const s = Date.now(); while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); } return false; };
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

await wait(/^[#$]\s?$/m, 20000);
await page.waitForTimeout(800);

await run('cat /proc/version');
check(/^Browsix version 0\.9\.2-rb-[0-9a-f]+ \(build@\S+\) wasm\/js Browsix-Reborn$/m.test(await screen()), '/proc/version 与 uname 同源');

await run('head -6 /proc/cpuinfo');
check(/model name\s*: Browsix Virtual CPU/.test(await screen()), '/proc/cpuinfo 有 model name');

await run('head -1 /proc/meminfo');
check(/^MemTotal:\s+\d+ kB$/m.test(await screen()), '/proc/meminfo 有 MemTotal');

await run('cat /proc/uptime');
check(/^\d+\.\d+ \d+\.\d+$/m.test(await screen()), '/proc/uptime 是两列秒数');

await run('cat /proc/loadavg');
check(/^0\.00 0\.00 0\.00 \d+\/\d+ \d+$/m.test(await screen()), '/proc/loadavg 格式正确');

await run('ls /proc');
check(/\bself\b/.test(await screen()) && /\bversion\b/.test(await screen()), 'ls /proc 列出 self/version');
check(/^\d+$/m.test(await screen()), 'ls /proc 列出进程号');

await run('cat /proc/self/cmdline');
check(/cat/.test(await screen()), '/proc/self/cmdline 含程序名');

await run('cat /proc/self/status');
check(/^Name:\s+cat$/m.test(await screen()), '/proc/self/status 的 Name');
check(/^Pid:\s+\d+$/m.test(await screen()) && /^PPid:\s+\d+$/m.test(await screen()), 'status 有 Pid/PPid');
check(/^State:\s+[RSDZT] /m.test(await screen()), 'status 有 State 字母');

await run('ls -l /proc/self');
check(/^lrwxrwxrwx.*\bcwd$/m.test(await screen()) && /^lrwxrwxrwx.*\bexe$/m.test(await screen()), 'cwd/exe 显示为符号链接');

await run('cat /proc/999/status; echo "rc=$?"');
check(/No such file or directory/.test(await screen()) && /rc=1/.test(await screen()), '不存在的 pid 返回 ENOENT');

await run('cat /proc/stat');
check(/^cpu\s+\d+/m.test(await screen()) && /^processes \d+$/m.test(await screen()), '/proc/stat 有 cpu 与 processes');

// cd into kernel-owned directories (they have no on-disk inode)
await run('cd /proc && pwd');
check(/^\/proc$/m.test(await screen()), '可以 cd /proc');
await run('cat version | head -1');
check(/^Browsix version /m.test(await screen()), '在 /proc 里可以用相对路径');
await run('cd /proc/self && pwd && ls');
check(/^\/proc\/self$/m.test(await screen()) && /cmdline/.test(await screen()), '可以 cd /proc/self');
await run('cd /dev && ls');
check(/null/.test(await screen()), '可以 cd /dev');
await run('cd /bin && ls');
check(/\bsh\b/.test(await screen()), '普通目录不受影响（cd /bin）');
await run('cd /');

check(errors.length === 0, '无未捕获页面错误' + (errors.length ? ': ' + errors[0] : ''));

if (fails) { console.log(fails + ' failure(s)'); process.exit(1); }
console.log('ALL PASS');
await browser.close();
