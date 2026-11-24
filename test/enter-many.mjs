import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1000, height: 620 } });
await p.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(false)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re,t=10000) => { const s=Date.now(); while(Date.now()-s<t){ if(re.test(await screen())) return true; await p.waitForTimeout(120);} return false; };
await wait(/^[#$]\s?$/m, 20000);
// 连续 6 次空回车
for (let i = 0; i < 6; i++) { await p.keyboard.press('Enter'); await p.waitForTimeout(350); }
console.log('--- 6 次回车后 ---');
console.log(JSON.stringify((await screen()).split('\n')));
// 再输入 ls
await p.keyboard.type('ls', {delay:20}); await p.keyboard.press('Enter');
await p.waitForTimeout(1500);
console.log('--- ls 之后 ---');
console.log((await screen()).split('\n').join('\n'));
await b.close();
