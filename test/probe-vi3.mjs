import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 900, height: 700 } });
await p.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
await p.waitForTimeout(2500);
p.on('pageerror',e=>console.log('[e]',e.message.slice(0,200)));
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  return L.join('\n');
});
async function type(s, d = 80) { await p.keyboard.type(s, { delay: d }); }
await type('vi /tmp/z.txt'); await p.keyboard.press('Enter'); await p.waitForTimeout(2500);
await type('i'); await p.waitForTimeout(500);
await type('ab'); await p.waitForTimeout(500);
await p.keyboard.press('Escape'); await p.waitForTimeout(500);
await type(':wq'); await p.keyboard.press('Enter'); await p.waitForTimeout(1500);
await type('cat /tmp/z.txt'); await p.keyboard.press('Enter'); await p.waitForTimeout(1000);
const lines=(await screen()).split('\n').filter(l=>l.trim()); console.log(JSON.stringify(lines.slice(-8)));
await b.close();
