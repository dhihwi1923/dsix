// Record the terminal footage for the release video.
//
// Each clip gets its own browser context (so the filesystem and the
// terminal start clean) and its own Playwright video file.  Later,
// video/build.sh cuts them together with the title/end cards.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const RAW = path.resolve(here, '..', '.scratch/video/raw');
fs.rmSync(RAW, { recursive: true, force: true });
fs.mkdirSync(RAW, { recursive: true });

const BASE = process.env.BROWSIX_URL || 'http://127.0.0.1:8099/';
const SIZE = { width: 1920, height: 1080 };
const only = process.argv[2] || null;

const browser = await chromium.launch();

async function shot(names) {
  const ctx = await browser.newContext({ viewport: SIZE, recordVideo: { dir: RAW, size: SIZE } });
  const page = await ctx.newPage();
  await page.goto(BASE + names.url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 60000 });
  await page.waitForTimeout(3200);
  // bigger type for 1080p footage
  await page.evaluate(() => {
    if (window.__term) window.__term.options.fontSize = 24;
    window.dispatchEvent(new Event('resize'));
  });
  await page.waitForTimeout(600);
  await names.run(page);
  await page.waitForTimeout(400);
  const video = page.video();
  await page.close();
  const src = await video.path();
  const dst = path.join(RAW, names.name + '.webm');
  fs.renameSync(src, dst);
  console.log('clip:', names.name, (fs.statSync(dst).size / 1e6).toFixed(1) + ' MB');
  await ctx.close();
}

const type = (page, s, d = 45) => page.keyboard.type(s, { delay: d });
const enter = (page) => page.keyboard.press('Enter');

const clips = [
  {
    name: 'clip1-boot',
    url: '?user=browsix',
    run: async (page) => {
      await page.waitForTimeout(1200);
      await type(page, 'uname -a', 50); await enter(page); await page.waitForTimeout(1500);
      await type(page, 'neofetch', 55); await enter(page); await page.waitForTimeout(3000);
    },
  },
  {
    name: 'clip2-procs',
    url: '?user=browsix',
    run: async (page) => {
      await type(page, 'sleep 60 | cat &', 55); await enter(page); await page.waitForTimeout(1600);
      await type(page, 'ps', 90); await enter(page); await page.waitForTimeout(2600);
      await type(page, 'sleep 30', 75); await enter(page); await page.waitForTimeout(1400);
      await page.keyboard.press('Control+z'); await page.waitForTimeout(1200);
      await type(page, 'jobs', 90); await enter(page); await page.waitForTimeout(2400);
    },
  },
  {
    name: 'clip3-edit',
    url: '?user=browsix',
    run: async (page) => {
      await type(page, 'vi /tmp/note.txt', 45); await enter(page); await page.waitForTimeout(1700);
      await page.keyboard.press('i'); await page.waitForTimeout(400);
      await type(page, '浏览器里的 POSIX 系统', 85);
      await enter(page);
      await type(page, '每个进程一个 Worker', 85);
      await page.waitForTimeout(500);
      await page.keyboard.press('Escape'); await page.waitForTimeout(400);
      await type(page, ':wq', 110); await enter(page); await page.waitForTimeout(1400);
      await type(page, 'cat /tmp/note.txt', 45); await enter(page); await page.waitForTimeout(2200);
    },
  },
  {
    name: 'clip4-tar',
    url: '?user=browsix',
    run: async (page) => {
      await type(page, 'mkdir -p /tmp/demo/sub', 22); await enter(page); await page.waitForTimeout(500);
      await type(page, 'echo 你好，世界 > /tmp/demo/sub/你好.txt', 40); await enter(page); await page.waitForTimeout(800);
      await type(page, "printf '0001c8ff' | xxd -r > /tmp/demo/bin.dat", 22); await enter(page); await page.waitForTimeout(800);
      await type(page, 'tar -cvf /tmp/demo.tar /tmp/demo', 25); await enter(page); await page.waitForTimeout(1800);
      await type(page, 'tar -tvf /tmp/demo.tar', 35); await enter(page); await page.waitForTimeout(2200);
      await type(page, 'cal 9 1752', 60); await enter(page); await page.waitForTimeout(2400);
      await page.click('[data-tab="serial"]'); await page.waitForTimeout(2600);
    },
  },
  {
    name: 'clip5-tabs',
    url: '?user=browsix&consoles=1',
    run: async (page) => {
      await page.click('#tab-add'); await page.waitForTimeout(3000);
      await type(page, 'cd /tmp; pwd', 55); await enter(page); await page.waitForTimeout(1600);
      await page.click('[data-tab="c0"]'); await page.waitForTimeout(900);
      await type(page, 'pwd', 60); await enter(page); await page.waitForTimeout(1500);
      await page.click('[data-tab="c1"]'); await page.waitForTimeout(900);
      await type(page, 'ps', 70); await enter(page); await page.waitForTimeout(2600);
    },
  },
];

for (const c of clips) {
  if (only && c.name !== only) continue;
  await shot(c);
}
await browser.close();
console.log('done');
