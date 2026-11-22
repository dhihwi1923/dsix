import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 960, height: 560 } });
p.on('console', m => { const t = m.text(); if (/kernel/.test(t)) console.log('[c]', t.slice(0,150)); });
await p.goto('http://127.0.0.1:8099/');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
const tasks = () => p.evaluate(() => Object.keys(window.kernel.tasks).map(id => (+id)+':'+window.kernel.tasks[id].state+'/pg'+window.kernel.tasks[id].pgid+'/'+window.kernel.tasks[id].exePath).join(' '));
const wait = async (re,t=12000) => { const s=Date.now(); while(Date.now()-s<t){ if(re.test(await screen())) return true; await p.waitForTimeout(120);} return false; };
await wait(/^#\s?$/m, 20000);
await p.keyboard.type('sleep 60 &', {delay:4}); await p.keyboard.press('Enter');
await p.waitForTimeout(1000);
console.log('start:', await tasks());
await p.keyboard.type('jobs', {delay:4}); await p.keyboard.press('Enter'); await p.waitForTimeout(800);
await p.keyboard.type('kill %1', {delay:4}); await p.keyboard.press('Enter');
await p.waitForTimeout(1500);
console.log('after kill %1:', await tasks());
await p.keyboard.type('jobs', {delay:4}); await p.keyboard.press('Enter'); await p.waitForTimeout(900);
console.log('screen:\n' + await screen());
await b.close();
