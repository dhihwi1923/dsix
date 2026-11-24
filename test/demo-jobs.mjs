// Screenshot: a job-control session.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1080, height: 680 } });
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
const type = async (s, ms=1200) => { await p.keyboard.type(s, {delay:5}); await p.keyboard.press('Enter'); await p.waitForTimeout(ms); };

await type('sleep 300 &');
await type('sleep 300', 900);
await p.keyboard.press('Control+z'); await p.waitForTimeout(1200);
await type('jobs');
await type('ps');
await type('bg %2', 900);
await type('jobs');
await type('fg %2', 900);
await p.keyboard.press('Control+c'); await p.waitForTimeout(1200);
await type('kill %1', 900);
await type('jobs');
await p.screenshot({ path: 'test/demo-jobs.png' });
console.log(await screen());
await b.close();
