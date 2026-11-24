import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 960, height: 560 } });
p.on('pageerror', e => console.log('[pageerror]', e.message.slice(0,200)));
p.on('console', m => { const t=m.text(); if (/kernel|exited|exit pid/.test(t)) console.log('[c]', t.slice(0,140)); });
await p.addInitScript(() => { window.__TTY_DEBUG = true; });
await p.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
const tasks = () => p.evaluate(() => Object.keys(window.kernel.tasks).map(id => (+id)+':'+window.kernel.tasks[id].state).join(' '));
const wait = async (re,t=10000) => { const s=Date.now(); while(Date.now()-s<t){ if(re.test(await screen())) return true; await p.waitForTimeout(120);} return false; };
await wait(/^[#$]\s?$/m, 20000);
await p.keyboard.type('exit', {delay:5}); await p.keyboard.press('Enter');
await p.waitForTimeout(2500);
console.log('tasks:', await tasks());
console.log('tail:', JSON.stringify((await screen()).split('\n').filter(l=>l.trim()).slice(-4)));
await b.close();
