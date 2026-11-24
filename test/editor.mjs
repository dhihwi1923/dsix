// Line editor: history, cursor movement, word ops, completion.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';

const URL = process.argv[2] || (process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } });
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });

const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re, t = 12000) => {
  const s = Date.now();
  while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); }
  return false;
};
const line = () => page.evaluate(() => window.kernel.editor.getLine());
const promptCount = async () => (await screen()).split('\n').filter(l => /^[#$]\s?$/.test(l)).length;

let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
async function settle() {
  const before = await promptCount();
  const s = Date.now();
  while (Date.now() - s < 12000) {
    if (await promptCount() > before) return true;
    await page.waitForTimeout(120);
  }
  return false;
}

await page.goto(URL);
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
await wait(/^[#$]\s?$/m, 20000);

// 1. cursor movement + insertion in the middle
await page.keyboard.type('echo ac', { delay: 30 });
await page.keyboard.press('ArrowLeft');
await page.keyboard.type('b', { delay: 30 });
check((await line()) === 'echo abc', '← 移动光标并在中间插入');
await page.keyboard.press('Enter');
check(await wait(/^abc$/m), '编辑后的命令行正确执行');
await settle();

// 2. Ctrl-A / Ctrl-E / Ctrl-K
await page.keyboard.type('echo xyz', { delay: 20 });
await page.keyboard.press('Control+a');
await page.keyboard.press('Control+k');
check((await line()) === '', 'Ctrl-A 到行首 + Ctrl-K 删到行尾');
await page.keyboard.type('echo first', { delay: 20 });
await page.keyboard.press('Enter');
await settle();

// 3. word delete (Ctrl-W)
await page.keyboard.type('echo one two three', { delay: 20 });
await page.keyboard.press('Control+w');
check(!/three/.test(await line()), 'Ctrl-W 删除前一个词');
await page.keyboard.press('Control+u');
await settle();

// 4. history: up recalls, down returns to the draft
await page.keyboard.type('echo hist-marker', { delay: 20 });
await page.keyboard.press('Enter');
await wait(/^hist-marker$/m);
await settle();
await page.keyboard.press('ArrowUp');
check(/echo hist-marker/.test(await line()), '↑ 取回上一条历史');
await page.keyboard.press('ArrowDown');
check((await line()) === '', '↓ 回到空草稿');

// 5. history survives multiple entries
await page.keyboard.type('echo h1', { delay: 15 });
await page.keyboard.press('Enter'); await settle();
await page.keyboard.type('echo h2', { delay: 15 });
await page.keyboard.press('Enter'); await settle();
await page.keyboard.press('ArrowUp');
const up1 = await line();
await page.keyboard.press('ArrowUp');
const up2 = await line();
check(up1 === 'echo h2' && up2 === 'echo h1', '连续 ↑ 按顺序回历史');
await page.keyboard.press('Control+u');
await settle();

// 6. Tab completes a command name
await page.keyboard.type('ech', { delay: 20 });
await page.keyboard.press('Tab');
await page.waitForTimeout(700);
check((await line()) === 'echo ', 'Tab 补全命令名（ech → echo)');
await page.keyboard.type('tabbed', { delay: 20 });
await page.keyboard.press('Enter');
check(await wait(/^tabbed$/m), '补全后的命令可执行');
await settle();

// 7. Tab completes a path
await page.keyboard.type('cat /etc/hos', { delay: 20 });
await page.keyboard.press('Tab');
await page.waitForTimeout(700);
check(/\/etc\/hostname$/.test(await line()), 'Tab 补全文件路径');
await page.keyboard.press('Control+u');
await settle();

// 8. backspace and Delete
await page.keyboard.type('echo abcd', { delay: 15 });
await page.keyboard.press('Backspace');
await page.keyboard.press('Backspace');
check((await line()) === 'echo ab', '退格删除字符');
await page.keyboard.press('Enter');
await settle();

await page.keyboard.type('echo xy', { delay: 15 });
await page.keyboard.press('ArrowLeft');
await page.keyboard.press('Delete');
check((await line()) === 'echo x', 'Delete 删除光标处字符');
await page.keyboard.press('Control+u');
await settle();

// 9. shell still alive after all that
await page.keyboard.type('echo editor-ok', { delay: 15 });
await page.keyboard.press('Enter');
check(await wait(/^editor-ok$/m, 10000), '编辑器操作后 shell 仍然正常');

check(errors.length === 0, '无未捕获页面错误');
await page.screenshot({ path: 'test/editor.png' });
console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failure(s)`);
await browser.close();
process.exit(fails === 0 && errors.length === 0 ? 0 : 1);
