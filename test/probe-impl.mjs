import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 700 } });
page.on('pageerror', e => console.log('[pageerror]', (e.stack || e.message).split('\n')[0]));
await page.goto('http://127.0.0.1:8099/');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
await page.waitForTimeout(2000);
const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) { const s = l.translateToString(true); if (s.trim()) L.push(s); } }
  return L.join('\n');
});
async function settle(timeout = 12000) {
  const start = Date.now();
  let last = null, stableSince = Date.now();
  while (Date.now() - start < timeout) {
    const s = await screen();
    const tail = s.trimEnd().split('\n').pop() || '';
    if (tail === '#' || tail === '# ' || /^# $/.test(tail)) {
      if (s === last) { if (Date.now() - stableSince > 400) return true; }
      else { last = s; stableSince = Date.now(); }
    } else { last = s; stableSince = Date.now(); }
    await page.waitForTimeout(120);
  }
  return false;
}
for (const c of process.argv.slice(2)) {
  await page.keyboard.type(c, { delay: 3 });
  await page.keyboard.press('Enter');
  const ok = await settle();
  const tail = (await screen()).trimEnd().split('\n').slice(-4).join(' | ');
  console.log((ok ? 'OK    ' : 'STUCK ') + JSON.stringify(c) + '  → ' + tail);
  if (!ok) break;
}
await browser.close();
