import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 960, height: 560 } });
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
// 连续空回车
for (let i = 0; i < 3; i++) { await p.keyboard.press('Enter'); await p.waitForTimeout(500); }
console.log('空回车后 tasks:', await tasks(), '| 屏幕尾:', JSON.stringify((await screen()).split('\n').filter(l=>l.trim()).slice(-3)));
// 嵌套里连续回车
await p.keyboard.type('sh',{delay:6}); await p.keyboard.press('Enter'); await p.waitForTimeout(2000);
for (let i = 0; i < 3; i++) { await p.keyboard.press('Enter'); await p.waitForTimeout(500); }
console.log('嵌套里空回车后 tasks:', await tasks(), '| 屏幕尾:', JSON.stringify((await screen()).split('\n').filter(l=>l.trim()).slice(-4)));
await p.keyboard.type('echo still-here',{delay:6}); await p.keyboard.press('Enter'); await p.waitForTimeout(1500);
console.log('嵌套仍可用:', /still-here/.test(await screen()));
await b.close();
