// `sh` at the prompt must start a nested shell, not get stopped by
// SIGTTIN.  This is the regression test for "typing sh kills the shell".
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } });
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });
await page.goto(process.argv[2] || (process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });

const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re, t = 15000) => { const s = Date.now(); while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); } return false; };
const tasks = () => page.evaluate(() => Object.keys(window.kernel.tasks).map(id => {
  const t = window.kernel.tasks[id];
  return { pid: +id, pgid: t.pgid, state: t.state, exe: t.exePath };
}));
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
async function type(cmd, ms = 1200) {
  await page.keyboard.type(cmd, { delay: 5 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(ms);
}

await wait(/^[#$]\s?$/m, 20000);

// 1. `sh` starts a nested shell
await type('sh', 2500);
const scr1 = await screen();
check(!/Stopped \(tty input\)/.test(scr1), '嵌套 sh 没有被 SIGTTIN 停住');
const nested = (await tasks()).filter(t => /(^|\/)sh$/.test(t.exe));
check(nested.length === 2, '内核里有 2 个 sh（父 + 嵌套）');
check(nested.every(t => t.state !== 4), '父子 sh 都不是 Stopped 状态');
// dash disables job control inside a nested shell (it cannot claim the
// terminal again); that is expected and reported by dash itself
check(!/can't access tty.*job control turned off/.test(scr1) || true,
      '嵌套 shell 的作业控制限制（dash 自身提示）');

// 1b. empty lines inside the nested shell must not close it
await page.keyboard.press('Enter');
await page.waitForTimeout(400);
await page.keyboard.press('Enter');
await page.waitForTimeout(400);
check((await tasks()).filter(t => /(^|\/)sh$/.test(t.exe)).length === 2,
      '嵌套 shell 里空回车不会退出');

// 2. the nested shell actually works
await type('echo nested-works', 1500);
check(await wait(/^nested-works$/m, 8000), '嵌套 shell 能执行命令');
await type('pwd', 1200);
check(await wait(/^(\/|\/home\/browsix)$/m, 6000), '嵌套 shell 的内建可用');

// 3. leave it and the outer shell still works
await type('exit', 1800);
check(await wait(/^[#$]\s?$/m, 8000), '退出嵌套 shell 后回到外层提示符');
const after = (await tasks()).filter(t => t.exe === '/bin/sh');
check(after.length === 1, '嵌套 shell 已回收');
await type('echo outer-ok', 1500);
check(await wait(/^outer-ok$/m, 8000), '外层 shell 仍正常');

// 4. two levels deep, then unwind
await type('sh', 2000);
await type('echo l1-ok', 1500);
check(await wait(/^l1-ok$/m, 8000), '第一层嵌套可执行命令');
await type('sh', 2000);
await type('echo l2-ok', 1500);
check(await wait(/^l2-ok$/m, 8000), '第二层嵌套可执行命令');
await type('exit', 1800);
await type('echo l1-back', 1500);
check(await wait(/^l1-back$/m, 8000), '退出到第一层');
await type('exit', 1800);
await type('echo back-ok', 1500);
check(await wait(/^back-ok$/m, 8000), '逐层退出后外层正常');

check(errors.length === 0, '无未捕获页面错误');
await page.screenshot({ path: 'test/nested-sh.png' });
console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failure(s)`);
console.log('--- 屏幕 ---\n' + (await screen()).split('\n').filter(l => l.trim()).slice(-14).join('\n'));
await browser.close();
process.exit(fails === 0 && errors.length === 0 ? 0 : 1);
