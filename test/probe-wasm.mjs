import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const cmds = process.argv.slice(2);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1000, height: 640 } });
p.on('pageerror', e => console.log('[e]', (e.stack || e.message).split('\n')[0]));
await p.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
await p.waitForTimeout(2200);
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) { const s = l.translateToString(true); if (s.trim()) L.push(s); } }
  return L.join('\n');
});
for (const c of cmds) {
  await p.keyboard.type(c, { delay: 2 });
  await p.keyboard.press('Enter');
  await p.waitForTimeout(2500);
  const s = await screen();
  console.log('$ ' + c + '\n' + s.split("\n").join("\n") + '\n---');
}
await b.close();
