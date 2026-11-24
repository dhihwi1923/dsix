import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 960, height: 560 } });
p.on('console', m => { const t=m.text(); if (/\[tty\]|\[2\||\[k\]/.test(t)) console.log('[c]', t.slice(0,140)); });
p.on('pageerror', e => console.log('[pageerror]', e.message.slice(0,200)));
await p.addInitScript(() => { window.__TTY_DEBUG = true; window.__STRACE = true; });
await p.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re,t=12000) => { const s=Date.now(); while(Date.now()-s<t){ if(re.test(await screen())) return true; await p.waitForTimeout(120);} return false; };
await wait(/^[#$]\s?$/m, 20000);
const type = async (c, ms=1200) => { await p.keyboard.type(c,{delay:8}); await p.keyboard.press('Enter'); await p.waitForTimeout(ms); };

await type('sh', 2500);
await type('echo inside-nested', 2000);
await type('exit', 2500);
await type('echo back-outside', 2000);
console.log((await screen()).split('\n').filter(l => l.trim()).join('\n'));
await b.close();
