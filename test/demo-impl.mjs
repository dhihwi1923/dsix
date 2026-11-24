// Demo: what the executables in this system actually are.
//   /bin/sh        -> Emscripten output (C compiled to JS)
//   /usr/bin/node  -> browser-node, a node.js-compatible runtime (JS)
//   /usr/bin/ls    -> shebang + plain JavaScript, run by browser-node
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 680 } });
await page.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  return L.join('\n');
});
async function wait(re, t = 20000) { const s = Date.now(); while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(120); } return false; }
await wait(/^[#$]\s?$/m, 20000);
const cmds = [
  'clear',
  'ls -l /bin/sh /usr/bin/node /usr/bin/ls',
  'cut -c1-72 /bin/sh | head -5',
  'head -3 /usr/bin/ls',
  'cut -c1-72 /usr/bin/node | head -2',
];
for (const c of cmds) {
  await page.keyboard.type(c, { delay: 5 });
  await page.keyboard.press('Enter');
  await wait(/[#$] /m, 8000);
  await page.waitForTimeout(700);
}
await page.screenshot({ path: 'test/demo-impl.png' });
console.log(await screen());
await browser.close();
