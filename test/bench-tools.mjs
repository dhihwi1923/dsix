// Rough benchmark: same job, JS tool vs C(wasi) tool.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const cases = [
  ['grep -c over 563 KB', 'grep -c . /usr/bin/node', 'grep-w -c . /usr/bin/node'],
  ['sort 20k lines', 'sort /usr/bin/node | wc -l', 'sort-w /usr/bin/node | wc -l'],
  ['cat 563 KB to wc', 'cat /usr/bin/node | wc -c', 'cat-w /usr/bin/node | wc -c'],
];
const browser = await chromium.launch();
for (const [label, js, c] of cases) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
  await page.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
  await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
  await page.waitForTimeout(2200);
  const screen = () => page.evaluate(() => {
    const b = window.__term.buffer.active; const L = [];
    for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
    return L.join('\n');
  });
  async function time(cmd) {
    await page.keyboard.type('time ' + cmd, { delay: 2 });
    await page.keyboard.press('Enter');
    let best = null;
    for (let i = 0; i < 200; i++) {
      await page.waitForTimeout(100);
      const m = (await screen()).match(/real (\d+m[\d.]+s)/g);
      if (m && m.length && /[#$]\s*$/.test((await screen()).trimEnd())) { best = m[m.length - 1]; break; }
    }
    return best;
  }
  const a = await time(js);
  const b = await time(c);
  console.log(label.padEnd(22) + ' JS ' + String(a).padEnd(12) + ' C ' + b);
  await page.close();
}
await browser.close();
