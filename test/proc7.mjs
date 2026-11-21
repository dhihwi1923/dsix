import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 900, height: 500 } });
await p.goto('http://127.0.0.1:8099/');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
const st = () => p.evaluate(() => ({ e: window.kernel.tty.echo, i: window.kernel.tty.icanon, s: window.kernel.tty.isig }));
const wait = async (re,t=10000) => { const s=Date.now(); while(Date.now()-s<t){ if(re.test(await screen())) return true; await p.waitForTimeout(120);} return false; };
await wait(/^#\s?$/m, 20000);
for (const c of ['stty raw', 'stty sane', 'echo 1 > /proc/tty/echo']) {
  await p.keyboard.type(c, {delay:5}); await p.keyboard.press('Enter');
  await p.waitForTimeout(1500);
  console.log(c, '→', JSON.stringify(await st()));
}
console.log((await screen()).split('\n').filter(l=>l.trim()).join('\n'));
await b.close();
