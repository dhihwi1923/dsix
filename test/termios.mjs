// termios semantics through the /proc/tty control surface + stty(1).
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 980, height: 600 } });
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
const wait = async (re,t=15000) => { const s=Date.now(); while(Date.now()-s<t){ if(re.test(await screen())) return true; await p.waitForTimeout(120);} return false; };
let fails = 0;
const check = (ok, label) => { console.log((ok?'PASS ':'FAIL ')+label); if(!ok) fails++; };
// Count prompts so we can tell "the command finished" from "a prompt
// was already on screen".
async function promptCount() {
  return (await screen()).split('\n').filter(l => /^[#$]\s?$/.test(l)).length;
}
async function run(cmd, expect) {
  const before = await promptCount();
  await p.keyboard.type(cmd, {delay:3});
  await p.keyboard.press('Enter');
  if (expect) return wait(expect, 10000);
  const start = Date.now();
  while (Date.now() - start < 10000) {
    if (await promptCount() > before) return true;
    await p.waitForTimeout(120);
  }
  return false;
}
const state = () => p.evaluate(() => ({
  echo: window.kernel.tty.echo, icanon: window.kernel.tty.icanon, isig: window.kernel.tty.isig,
}));

await wait(/^[#$]\s?$/m, 20000);

check(await run('cat /proc/tty/size', /^\d+ \d+$/m), '/proc/tty/size 可读');
check(await run('stty size', /^\d+ \d+$/m), 'stty size 输出窗口大小');
check(await run('stty -a', /icanon/), 'stty -a 输出模式');

await run('stty -echo');
check((await state()).echo === false, 'stty -echo 真的关掉内核回显');
await run('stty echo');
check((await state()).echo === true, 'stty echo 恢复回显');

// echo off must actually stop the characters from being echoed
await run('stty -echo');
await p.keyboard.type('echo hidden-typing', {delay:3});
await p.keyboard.press('Enter');
await p.waitForTimeout(900);
const scr = await screen();
check(scr.includes('hidden-typing') && !scr.includes('echo hidden-typing'), '关闭回显后输入不再回显，但命令仍执行');
await run('stty echo');

// raw mode is for foreground programs (vim, less, ...).  Putting the
// *shell's own* terminal in raw mode desynchronises dash, which is a
// documented limitation until the line editor moves into the tty.
await run('stty sane');
await run('stty raw');
let s = await state();
check(s.icanon === false && s.echo === false && s.isig === false, 'stty raw → 无行缓冲/无回显/无信号键');

check(errors.length === 0, '无未捕获页面错误');
console.log('\n--- 屏幕 ---\n' + (await screen()).split('\n').filter(l=>l.trim()).join('\n'));
await b.close();
process.exit(fails === 0 ? 0 : 1);
