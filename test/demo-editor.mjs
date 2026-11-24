// A demo session that shows off the line editor: history recall,
// tab completion and mid-line editing.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 660 } });
await page.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re, t = 12000) => { const s = Date.now(); while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(120); } return false; };
const settle = async () => { const before = (await screen()).split('\n').filter(l => /^[#$]\s?$/.test(l)).length; const s = Date.now(); while (Date.now() - s < 12000) { if ((await screen()).split('\n').filter(l => /^[#$]\s?$/.test(l)).length > before) return; await page.waitForTimeout(120); } };

await wait(/^[#$]\s?$/m, 20000);
await page.keyboard.type('clear', { delay: 5 }); await page.keyboard.press('Enter'); await settle();
await page.keyboard.type('uname -a', { delay: 8 }); await page.keyboard.press('Enter'); await settle();
await page.keyboard.type('cat /etc/hos', { delay: 25 });
await page.keyboard.press('Tab');            // completes to /etc/hostname
await page.waitForTimeout(600);
await page.keyboard.press('Enter'); await settle();
await page.keyboard.type('ech', { delay: 30 });
await page.keyboard.press('Tab');            // completes to "echo "
await page.waitForTimeout(500);
await page.keyboard.type('completion works', { delay: 8 });
await page.keyboard.press('Enter'); await settle();
await page.keyboard.type('echo AC', { delay: 20 });
await page.keyboard.press('ArrowLeft');      // move before C
await page.keyboard.type('B', { delay: 20 }); // -> echo ABC
await page.keyboard.press('Enter'); await settle();
await page.keyboard.type('echo history test', { delay: 8 }); await page.keyboard.press('Enter'); await settle();
await page.keyboard.press('ArrowUp');        // recall
await page.waitForTimeout(400);
await page.keyboard.press('Enter'); await settle();
await page.keyboard.type('stty -a', { delay: 8 }); await page.keyboard.press('Enter'); await settle();
await page.screenshot({ path: 'test/demo-editor.png' });
console.log(await screen());
await browser.close();
