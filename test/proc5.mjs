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
async function wait(re,t=12000){const s=Date.now();while(Date.now()-s<t){if(re.test(await screen()))return true;await p.waitForTimeout(120);}return false;}
console.log('prompt:', await wait(/^#\s?$/m, 20000));
await p.keyboard.type('cat /proc/tty/size', {delay:5});
await p.keyboard.press('Enter');
await p.waitForTimeout(3000);
console.log(await screen());
console.log('state:', JSON.stringify(await p.evaluate(() => ({
  tasks: Object.keys(window.kernel.tasks).map(id => ({pid:+id, s:window.kernel.tasks[id].state, exe:window.kernel.tasks[id].exePath})),
  waiter: !!window.kernel.tty.readWaiter, q: window.kernel.tty.queuedBytes, fg: window.kernel.ttyFgPid,
}))));
await b.close();
