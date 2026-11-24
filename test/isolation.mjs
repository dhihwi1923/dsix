// The kernel runs on the main thread: any syscall handler that throws
// used to kill every process at once.  Force a throw and make sure the
// shell keeps working.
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
async function wait(re,t=12000){const s=Date.now();while(Date.now()-s<t){if(re.test(await screen()))return true;await p.waitForTimeout(100);}return false;}
await wait(/^[#$]\s?$/m, 20000);
await p.keyboard.type('echo before-crash', {delay:3}); await p.keyboard.press('Enter');
await wait(/before-crash/, 8000);

// make one syscall handler explode
await p.evaluate(() => {
  const orig = window.kernel.syscalls.getpid;
  window.kernel.syscalls.getpid = function () { throw new Error('injected syscall bug'); };
  window.__restoreGetpid = orig;
});
await p.keyboard.type('echo triggering-syscall', {delay:3}); await p.keyboard.press('Enter');
await wait(/^[#$]\s?$/m, 12000);
await p.waitForTimeout(500);
await p.evaluate(() => { window.kernel.syscalls.getpid = window.__restoreGetpid; });

await p.keyboard.type('echo still-alive', {delay:3}); await p.keyboard.press('Enter');
// must match the *output* line, not the echoed command
const ok = await wait(/^still-alive$/m, 12000);
console.log((ok ? 'PASS ' : 'FAIL ') + '内核在 syscall 抛异常后仍可用');
console.log((errors.length === 0 ? 'PASS ' : 'FAIL ') + '没有未捕获的页面错误' + (errors.length ? ': ' + errors[0] : ''));
console.log('\n--- 屏幕 ---');
console.log((await screen()).split('\n').filter(l => l.trim()).join('\n'));
await b.close();
process.exit(ok && errors.length === 0 ? 0 : 1);
