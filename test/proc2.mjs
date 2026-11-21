import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage();
p.on('pageerror', e => console.log('[pageerror]', e.message.slice(0,200)));
await p.goto('http://127.0.0.1:8099/');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
async function wait(re,t=12000){const s=Date.now();while(Date.now()-s<t){if(re.test(await screen()))return true;await p.waitForTimeout(120);}return false;}
await wait(/^#\s?$/m, 20000);
for (const c of ['cat /proc/tty/size', 'stty size', 'cat /proc/tty/echo']) {
  await p.keyboard.type(c, {delay:3}); await p.keyboard.press('Enter');
  const ok = await wait(/^#\s?$/m, 8000);
  console.log('[' + c + '] prompt=' + ok + ' tail=' + JSON.stringify((await screen()).split('\n').filter(l=>l.trim()).slice(-2)));
}
await b.close();
