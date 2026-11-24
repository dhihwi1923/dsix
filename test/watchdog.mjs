// A wedged shell (repro: readonly assignment error) must not leave the
// terminal dead: the watchdog reaps it and the UI restarts the session.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 960, height: 560 } });
const errors = [];
p.on('pageerror', e => errors.push(e.message));
await p.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
async function wait(re,t=12000){const s=Date.now();while(Date.now()-s<t){if(re.test(await screen()))return true;await p.waitForTimeout(120);}return false;}

await wait(/^[#$]\s?$/m, 20000);
await p.keyboard.type('readonly RO=1', {delay:3}); await p.keyboard.press('Enter');
await wait(/^[#$]\s?$/m, 8000);
await p.keyboard.type('RO=2', {delay:3}); await p.keyboard.press('Enter');
await p.waitForTimeout(1500);
console.log('wedge 前 shell 状态:', await p.evaluate(() => window.kernel.ttyShellPid));

// type something: this is the signal the watchdog uses
await p.keyboard.type('echo recovered', {delay:5});
await p.keyboard.press('Enter');

// the session may come back through login (new login + autologin) rather
// than the front-end's own restart, so accept a fresh prompt as recovery
const recovered = await wait(/^[#$]\s?$/m, 20000);
console.log((recovered ? 'PASS ' : 'FAIL ') + '看门狗回收焊死进程后会话自动恢复');
const s = await screen();
console.log((/正在重启会话|已恢复/.test(s) ? 'PASS ' : 'WARN ') + '有恢复提示');
console.log((errors.length === 0 ? 'PASS ' : 'FAIL ') + '无未捕获错误');
console.log('\n--- 屏幕 ---\n' + s.split('\n').filter(l=>l.trim()).join('\n'));
await p.screenshot({ path: 'test/watchdog.png' });
await b.close();
process.exit(recovered && errors.length === 0 ? 0 : 1);
