// One continuous take: the whole demo in a single session, with `clear`
// between scenes, so the terminal never "reboots" in the middle of the
// video.  Scene start times are written next to the recording and used by
// build.py to place the captions.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WORK = path.resolve(here, '..', '.scratch/video');
const RAW = path.join(WORK, 'raw');
fs.rmSync(RAW, { recursive: true, force: true });
fs.mkdirSync(RAW, { recursive: true });

const BASE = process.env.BROWSIX_URL || 'http://127.0.0.1:8099/';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 },
  recordVideo: { dir: RAW, size: { width: 1920, height: 1080 } } });
const page = await ctx.newPage();
const t0 = Date.now();
const marks = {};
const mark = (n) => { marks[n] = (Date.now() - t0) / 1000; console.log(n, marks[n].toFixed(2)); };

const type = (s, d = 45) => page.keyboard.type(s, { delay: d });
const enter = () => page.keyboard.press('Enter');

await page.goto(BASE + '?user=browsix&consoles=1', { waitUntil: 'load' });
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 60000 });
await page.waitForTimeout(3400);
await page.evaluate(() => {
  if (window.__term) window.__term.options.fontSize = 24;
  window.dispatchEvent(new Event('resize'));
});
await page.waitForTimeout(700);

// ---- scene 1: what it is ----------------------------------------------
mark('s1');
await type('uname -a', 50); await enter(); await page.waitForTimeout(1700);
await type('neofetch', 55); await enter(); await page.waitForTimeout(3600);

// ---- scene 2: processes and job control -------------------------------
await type('clear', 60); await enter(); await page.waitForTimeout(500);
mark('s2');
await type('sleep 60 | cat &', 55); await enter(); await page.waitForTimeout(1500);
await type('ps', 90); await enter(); await page.waitForTimeout(3000);
await type('sleep 30', 80); await enter(); await page.waitForTimeout(1300);
await page.keyboard.press('Control+z'); await page.waitForTimeout(1300);
await type('jobs', 90); await enter(); await page.waitForTimeout(2600);

// ---- scene 3: the editor ---------------------------------------------
await type('clear', 60); await enter(); await page.waitForTimeout(500);
mark('s3');
await type('vi /tmp/note.txt', 45); await enter(); await page.waitForTimeout(1700);
await page.keyboard.press('i'); await page.waitForTimeout(400);
await type('浏览器里的 POSIX 系统', 85); await enter();
await type('每个进程一个 Worker', 85); await page.waitForTimeout(500);
await page.keyboard.press('Escape'); await page.waitForTimeout(400);
await type(':wq', 110); await enter(); await page.waitForTimeout(1400);
await type('cat /tmp/note.txt', 45); await enter(); await page.waitForTimeout(3000);

// ---- scene 4: files, archives, calendar ------------------------------
await type('clear', 60); await enter(); await page.waitForTimeout(500);
mark('s4');
await type('mkdir -p /tmp/demo/sub', 22); await enter(); await page.waitForTimeout(400);
await type('echo 你好，世界 > /tmp/demo/sub/你好.txt', 45); await enter(); await page.waitForTimeout(700);
await type("printf '0001c8ff' | xxd -r > /tmp/demo/bin.dat", 22); await enter(); await page.waitForTimeout(700);
await type('tar -cvf /tmp/demo.tar /tmp/demo', 25); await enter(); await page.waitForTimeout(1800);
await type('tar -tvf /tmp/demo.tar', 35); await enter(); await page.waitForTimeout(2400);
await type('cal 9 1752', 60); await enter(); await page.waitForTimeout(2600);
// the serial console tab, then back
await page.click('[data-tab="serial"]'); await page.waitForTimeout(2800);
await page.click('[data-tab="c0"]'); await page.waitForTimeout(900);

// ---- scene 5: a second virtual console -------------------------------
mark('s5');
await page.click('#tab-add'); await page.waitForTimeout(3200);
await type('cd /tmp; pwd', 55); await enter(); await page.waitForTimeout(1700);
await page.click('[data-tab="c0"]'); await page.waitForTimeout(900);
await type('pwd', 60); await enter(); await page.waitForTimeout(1600);
await page.click('[data-tab="c1"]'); await page.waitForTimeout(900);
await type('ps', 70); await enter(); await page.waitForTimeout(3000);
mark('end');

const video = page.video();
await page.close();
const src = await video.path();
fs.renameSync(src, path.join(RAW, 'take.webm'));
await ctx.close();
fs.writeFileSync(path.join(WORK, 'marks.json'),
  JSON.stringify({ ...marks, total: (Date.now() - t0) / 1000 }, null, 2));
console.log('take done', fs.statSync(path.join(RAW, 'take.webm')).size / 1e6, 'MB');
await browser.close();
