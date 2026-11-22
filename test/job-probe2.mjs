import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 980, height: 600 } });
p.on('pageerror', e => console.log('[pageerror]', e.message.slice(0,200)));
await p.goto('http://127.0.0.1:8099/');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re,t=12000) => { const s=Date.now(); while(Date.now()-s<t){ if(re.test(await screen())) return true; await p.waitForTimeout(120);} return false; };
const states = () => p.evaluate(() => Object.keys(window.kernel.tasks).map(id => (+id) + ':' + window.kernel.tasks[id].state + '/pg' + window.kernel.tasks[id].pgid).join(' '));
await wait(/^#\s?$/m, 20000);

const steps = [
  ['sleep 60', 900],                 // foreground, then ^Z
  ['^Z', 1200],
  ['jobs', 1000],
  ['bg %1', 1000],
  ['jobs', 1000],
  ['fg %1', 1000],                   // resume in foreground
  ['^C', 1200],                      // kill it
  ['jobs', 1000],
];
for (const [cmd, pause] of steps) {
  if (cmd === '^Z') await p.keyboard.press('Control+z');
  else if (cmd === '^C') await p.keyboard.press('Control+c');
  else { await p.keyboard.type(cmd, {delay:4}); await p.keyboard.press('Enter'); }
  await p.waitForTimeout(pause);
  console.log('after [' + cmd + '] tasks=' + (await states()));
}
console.log('--- SCREEN ---');
console.log(await screen());
await b.close();
