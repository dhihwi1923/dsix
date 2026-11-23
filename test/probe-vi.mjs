import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 900, height: 700 } });
p.on('pageerror', e => { if (!/value is out of bounds/.test(e.message)) console.log('[e]', e.message); });
p.on('console', m => { const t = m.text(); if (/error|Error/.test(t)) console.log('[c]', t.slice(0, 160)); });
await p.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
await p.waitForTimeout(2500);
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  return L.join('\n');
});
async function type(s, d = 20) { await p.keyboard.type(s, { delay: d }); }
await type('vi /tmp/v.txt'); await p.keyboard.press('Enter'); await p.waitForTimeout(2500);
console.log('vi screen:', JSON.stringify((await screen()).split('\n').filter(l=>l.trim()).slice(-6)));
await type('i'); await p.waitForTimeout(400);
await type('hello world', 30);
await p.keyboard.press('Enter');
await type('second line');
await p.keyboard.press('Escape');
await p.waitForTimeout(300);
console.log('after insert:', JSON.stringify((await screen()).split('\n').filter(l=>l.trim()).slice(-6)));
await type(':wq'); await p.keyboard.press('Enter'); await p.waitForTimeout(1200);
await type('cat /tmp/v.txt'); await p.keyboard.press('Enter'); await p.waitForTimeout(1000);
console.log('after cat:', JSON.stringify((await screen()).split('\n').filter(l=>l.trim()).slice(-6)));
await b.close();
