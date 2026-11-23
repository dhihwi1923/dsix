import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 900, height: 700 } });
p.on('console', m => { const t = m.text(); if (t.startsWith('[vi]')) console.log(t.slice(0, 120)); });
await p.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
await p.evaluate(() => { window.__VI_DEBUG = true; });
await p.waitForTimeout(2500);
async function type(s, d = 60) { await p.keyboard.type(s, { delay: d }); }
await type('vi /tmp/w.txt'); await p.keyboard.press('Enter'); await p.waitForTimeout(2500);
await type('i'); await p.waitForTimeout(300);
await type('ab'); await p.waitForTimeout(300);
await p.keyboard.press('Escape'); await p.waitForTimeout(300);
await type(':wq'); await p.keyboard.press('Enter'); await p.waitForTimeout(1200);
await type('cat /tmp/w.txt'); await p.keyboard.press('Enter'); await p.waitForTimeout(800);
await b.close();
