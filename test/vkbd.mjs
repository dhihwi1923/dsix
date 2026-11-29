// On-screen keyboard and the Chinese input box.
//
// The dock under the terminal supplies two things a phone cannot: the
// keys a phone keyboard lacks (Esc, Tab, arrows, Ctrl combinations,
// F1-F12) and a plain textarea that the phone's own IME can compose in
// -- its text is then pasted into the tty rather than sent as keys.
//
// Usage: node test/vkbd.mjs [url]

import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';

const base = process.argv[2] || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(base + '?user=browsix');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });

const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re, t = 15000) => {
  const s = Date.now();
  while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); }
  return false;
};
const promptCount = async () => (await screen()).split('\n').filter(l => /^[$#]\s?$/.test(l)).length;
async function settle(t = 20000) {
  const before = await promptCount();
  const s = Date.now();
  while (Date.now() - s < t) { if (await promptCount() > before) return true; await page.waitForTimeout(120); }
  return false;
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };

await wait(/^[$#]\s?$/m, 30000);

const dockH = () => page.evaluate(() =>
  parseInt(getComputedStyle(document.documentElement).getPropertyValue('--dock-h'), 10) || 0);
const visible = sel => page.evaluate(s => {
  const el = document.querySelector(s);
  return !!el && el.getClientRects().length > 0;
}, sel);

// ---- the dock is out of the way on a desktop keyboard ------------------
check(!(await visible('#dock')), '桌面默认不占用屏幕（dock 关闭）');
check(await page.evaluate(() => document.documentElement.style.getPropertyValue('--dock-h')) === '0px',
      '--dock-h 为 0，终端没有缩水');

// ---- open it ----------------------------------------------------------
const rowsBefore = await page.evaluate(() => window.__term.rows);
await page.click('#btn-vk');
await page.waitForTimeout(400);
check(await visible('#vk'), '点「⌨ 键盘」打开虚拟键盘');
check(await page.evaluate(() => document.getElementById('btn-vk').getAttribute('aria-pressed')) === 'true',
      '按钮 aria-pressed 跟着变');
const rowsAfter = await page.evaluate(() => window.__term.rows);
check(await dockH() > 0, '--dock-h 量出了键盘高度（' + (await dockH()) + 'px）');
check(rowsAfter < rowsBefore, '终端行数缩到键盘上沿（' + rowsBefore + ' → ' + rowsAfter + '）');
check(await page.evaluate(() => document.querySelectorAll('#vk-main .k').length) >= 10,
      '主键位（Esc/Tab/方向键/⌫/Fn）都在');

// ---- the keys really reach the tty ------------------------------------
await page.keyboard.type('echo 1', { delay: 5 });
await page.keyboard.press('Enter');
await settle();
await page.click('[data-key="up"]');           // history recall through the dock
check(await wait(/\$ echo 1/), '↑ 从虚拟键盘调到上一条历史');
await page.click('[data-key="bs"]');           // backspace twice: "echo 1" → "echo "
await page.click('[data-key="bs"]');
check(await wait(/\$ echo\s*$/), '⌫ 走的是内核行编辑器');

await page.keyboard.type('echo 1', { delay: 5 });
await page.keyboard.press('Enter');
await settle();
await page.click('[data-key="cc"]');
await page.waitForTimeout(600);
check((await screen()).trim().endsWith('$'), '^C 清掉当前行并给回提示符');

// a key must not steal focus from the terminal, or the next typed
// character would go nowhere
await page.evaluate(() => window.__term.focus());
await page.click('[data-key="esc"]');
await page.waitForTimeout(150);
check(await page.evaluate(() => document.activeElement === document.querySelector('.xterm-helper-textarea')),
      '点虚拟键不会把焦点从终端拿走');

// ---- one panel for everything else ------------------------------------
check(!(await visible('#vk-more')), '更多键默认收起');
await page.click('[data-key="fn"]');
await page.waitForTimeout(300);
check(await visible('#vk-more'), 'Fn 展开更多键');
check(await page.evaluate(() => !!document.querySelector('[data-key="f5"]')) &&
      await page.evaluate(() => !!document.querySelector('[data-key="cz"]')) &&
      await page.evaluate(() => !!document.querySelector('[data-key="sym:|"]')),
      'F1-F12 / ^Z / 符号都在里面');
check(await dockH() > 39, '展开后 --dock-h 变高');
await page.click('[data-key="fn"]');
await page.waitForTimeout(300);
check(!(await visible('#vk-more')), '再点一次收起');

// ^Z written by the dock really stops a job
await page.keyboard.type('sleep 30', { delay: 5 });
await page.keyboard.press('Enter');
await page.waitForTimeout(700);
await page.click('[data-key="fn"]');
await page.waitForTimeout(200);
await page.click('[data-key="cz"]');
await page.waitForTimeout(800);
await page.keyboard.type('jobs', { delay: 5 });
await page.keyboard.press('Enter');
check(await wait(/sleep 30[\s\S]*Stopped|Stopped/i, 4000), '^Z 真的挂起前台作业（jobs 里能看到）');
await page.keyboard.type('kill %1', { delay: 5 });
await page.keyboard.press('Enter');
await settle();
await page.click('[data-key="fn"]');
await page.waitForTimeout(200);

// ---- the Chinese input box -------------------------------------------
await page.click('#btn-ime');
await page.waitForTimeout(300);
check(await visible('#ime-input'), '点「中」出现输入框');
check(await page.evaluate(() => document.activeElement === document.getElementById('ime-input')),
      '打开后输入框直接拿到焦点（手机键盘会弹出来）');

// the phone IME composes inside a real textarea -- here we set the value
// the same way it would after compositionend
await page.fill('#ime-input', 'echo 你好世界');
await page.press('#ime-input', 'Enter');
check(await wait(/你好世界/), '中文经输入框送到终端并执行');
await page.waitForTimeout(300);
check(/^\$\s*$/m.test(await screen()), '执行完提示符还在');
check(await page.evaluate(() => document.getElementById('ime-input').value) === '',
      '发送后输入框清空');

// the wide characters are one cell each on screen: the echo has to be
// redrawn by the line editor, which measures CJK as two columns
await page.fill('#ime-input', 'printf "[%s]" 中文');
await page.press('#ime-input', 'Shift+Enter');
check(await wait(/\$ printf "\[%s\]" 中文/), '多字节文本进入行编辑器（CJK 占两列）');
await page.waitForTimeout(300);
check(!/\[中文\]/.test(await screen()), 'Shift+Enter 只插入、不执行');
check(await page.evaluate(() => document.getElementById('ime-input').value) === '',
      '插入后输入框也清空');

// ... and an empty send is a plain Enter
await page.click('#ime-send');
check(await wait(/\[中文\]/), '空着点「发送」就是回车（命令真的跑了）');
await settle();

// after a send the keyboard goes back to the terminal on purpose: a
// full-screen program (nano, tetris) that keeps receiving text meant for
// the tty looked dead otherwise (commit 666c648).  The box is still one
// tap away.
check(await page.evaluate(() => {
  const a = document.activeElement;
  return !!a && a.classList.contains('xterm-helper-textarea');
}), '发送后焦点交还给终端（全屏程序还能收到键盘）');
await page.keyboard.type('echo focus-back', { delay: 5 });
await page.keyboard.press('Enter');
check(await wait(/focus-back/), '发送后直接敲键盘进的是 shell');
await page.click('#ime-input');
check(await page.evaluate(() => document.activeElement === document.getElementById('ime-input')),
      '再点输入框还能继续用');

// a pasted multi-line snippet runs line by line
await page.fill('#ime-input', 'echo 一\necho 二');
await page.press('#ime-input', 'Enter');
check(await wait(/一[\s\S]*二/), '多行文本按行执行');

// ---- sticks across a reload ------------------------------------------
await page.reload();
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
await page.waitForTimeout(2500);
check(await visible('#dock') && await visible('#vk') && await visible('#ime-input'),
      '刷新后键盘和输入框还开着（记住了选择）');
await page.click('#btn-vk');
await page.waitForTimeout(200);
await page.click('#btn-ime');
await page.waitForTimeout(200);
check(!(await visible('#dock')), '两个都关掉后 dock 收起来，终端占满');

// ---- a phone gets it without asking ----------------------------------
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
phone.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push('phone: ' + e.message); });
await phone.goto(base + '?user=browsix&landing=1');
await phone.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
await phone.waitForTimeout(2500);
check(await phone.evaluate(() => getComputedStyle(document.getElementById('vk')).display) !== 'none',
      '手机（粗指针）默认打开虚拟键盘');
check(await phone.evaluate(() => document.getElementById('ime-bar').getClientRects().length === 0),
      '手机上中文输入框仍是要用时才开');
await phone.close();

check(errors.length === 0, '没有页面异常' + (errors.length ? '：' + errors[0] : ''));

await browser.close();
console.log(fails ? 'vkbd: ' + fails + ' failure(s)' : 'vkbd: all checks passed');
process.exit(fails ? 1 : 0);
