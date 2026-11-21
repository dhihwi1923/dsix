import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 900, height: 500 } });
p.on('pageerror', e => console.log('[pageerror]', e.message.slice(0,150)));
await p.goto('http://127.0.0.1:8099/');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
const st = () => p.evaluate(() => ({ echo: window.kernel.tty.echo, icanon: window.kernel.tty.icanon }));
const wait = async (re,t=10000) => { const s=Date.now(); while(Date.now()-s<t){ if(re.test(await screen())) return true; await p.waitForTimeout(120);} return false; };
await wait(/^#\s?$/m, 20000);
console.log('初始:', JSON.stringify(await st()));

await p.keyboard.type('echo 0 > /proc/tty/echo', {delay:3}); await p.keyboard.press('Enter');
await p.waitForTimeout(1200);
console.log('写 0 后:', JSON.stringify(await st()));

await p.keyboard.type('echo 1 > /proc/tty/echo', {delay:3}); await p.keyboard.press('Enter');
await p.waitForTimeout(1200);
console.log('写 1 后:', JSON.stringify(await st()));

await p.keyboard.type('stty raw', {delay:3}); await p.keyboard.press('Enter');
await p.waitForTimeout(1500);
console.log('stty raw 后:', JSON.stringify(await st()));
console.log(await screen());
await b.close();
