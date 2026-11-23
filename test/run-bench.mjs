import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const cmds = process.argv.slice(2);
const browser = await chromium.launch();
for (const cmd of cmds) {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await page.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
  await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
  await page.waitForTimeout(2200);
  await page.keyboard.type(cmd, { delay: 2 });
  await page.keyboard.press('Enter');
  for (let i = 0; i < 400; i++) {
    await page.waitForTimeout(200);
    const s = await page.evaluate(() => {
      const b = window.__term.buffer.active; const L = [];
      for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
      return L.join('\n');
    });
    if (/BEAST MODE|potato|Respect|performer|daily driver|That's something/.test(s)) {
      console.log('=== ' + cmd);
      console.log(s.split('\n').filter(l => /Round|Median|Best|Worst|Variance|SCORE|Verdict|Iterations/.test(l)).join('\n'));
      break;
    }
  }
  await page.close();
}
await browser.close();
