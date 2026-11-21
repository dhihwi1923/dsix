import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage();
const trace = [];
p.on('console', m => { const t = m.text(); trace.push(t); });
await p.addInitScript(() => { window.__STRACE = true; });
await p.goto('http://127.0.0.1:8099/');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
async function wait(re,t=12000){const s=Date.now();while(Date.now()-s<t){if(re.test(await screen()))return true;await p.waitForTimeout(100);}return false;}
await wait(/^#\s?$/m, 20000);
const mark = trace.length;
await p.keyboard.type('readonly RO=1', {delay:3}); await p.keyboard.press('Enter');
await wait(/^#\s?$/m, 8000);
await p.keyboard.type('RO=2', {delay:3}); await p.keyboard.press('Enter');
await p.waitForTimeout(3000);
console.log('--- 崩溃点前后的 syscall ---');
console.log(trace.slice(mark).slice(-25).join('\n'));
console.log('--- 屏幕 ---');
console.log((await screen()).split('\n').filter(l=>l.trim()).join('\n'));
const st = await p.evaluate(() => ({
  t: Object.keys(window.kernel.tasks).map(id => ({ pid:+id, s: window.kernel.tasks[id].state })),
  waiter: !!window.kernel.tty.readWaiter, q: window.kernel.tty.queuedBytes,
}));
console.log('STATE', JSON.stringify(st));
await b.close();
