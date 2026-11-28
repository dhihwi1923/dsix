// GNU nano: a real curses program, built for wasm and linked against
// ncurses compiled with terminfo baked in.  The binary is produced by
// scripts/build-nano.mjs; without it the suite is a no-op.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(process.argv[2] || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/') + '?user=browsix');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });

const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true).replace(/\s+$/, '')); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re, t = 20000) => {
  const s = Date.now();
  while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); }
  return false;
};
const promptCount = async () => (await screen()).split('\n').filter(l => /^[$#]\s?$/.test(l)).length;
async function settle(t = 25000) {
  const before = await promptCount();
  const s = Date.now();
  while (Date.now() - s < t) { if (await promptCount() > before) return true; await page.waitForTimeout(120); }
  return false;
}
async function run(cmd) {
  await page.keyboard.type(cmd, { delay: 2 });
  await page.keyboard.press('Enter');
  return settle();
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
const ttyState = () => page.evaluate(() => {
  const t = window.kernel.consoles[0].tty;
  return { icanon: t.icanon, echo: t.echo, isig: t.isig };
});

await wait(/^[$#]\s?$/m, 30000);

if (!(await wait(/nano/, 500))) {
  await run('nano --version');
  if (!(await wait(/GNU nano/, 15000))) {
    console.log('FAIL nano is not installed (run node scripts/fetch-nano.mjs && npm run build)');
    await browser.close();
    process.exit(1);
  }
}

// ---- it is the real thing ---------------------------------------------
await run('nano --version');
check(await wait(/GNU nano,? version 8\.7\.1/, 15000), 'nano --version 报得出 8.7.1');

// ---- create, type, save, exit ----------------------------------------
await page.keyboard.type('nano /tmp/nano1.txt', { delay: 2 });
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);
check(await wait(/GNU nano 8\.7\.1/), 'nano 起来后画出标题栏');
check(await wait(/\^G Help/), '底部快捷键栏在（curses 渲染）');

await page.keyboard.type('hello from nano', { delay: 10 });
await page.waitForTimeout(400);
check(await wait(/hello from nano/), '打字能进编辑区');

await page.keyboard.press('Control+o');
check(await wait(/Write to File:/, 5000), '^O 弹出写文件提示');
await page.keyboard.press('Enter');
check(await wait(/Wrote 1 line/, 8000), '回车保存，提示 Wrote 1 line');

await page.keyboard.press('Control+x');
await settle();
check((await ttyState()).icanon && (await ttyState()).echo, '退出后终端回到 cooked（icanon/echo 都回来了）');

await run('cat /tmp/nano1.txt');
check(await wait(/hello from nano/), '文件内容真的写进去了');

// ---- a new file is created in the cwd, not at the root ----------------
// wasi-libc strips the leading "/", so "/note.txt" and "note.txt" arrive
// at the host as the same string.  A root-level file must not be picked
// up when the user asked for a name that does not exist here.
await page.evaluate(() => new Promise((res) =>
  window.kernel.fs.writeFile('/shadowed.txt', 'ROOT\n', () => res())));
await page.keyboard.type('nano shadowed.txt', { delay: 2 });
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);
check(await wait(/\[ New File \]/, 5000), '根目录的同名文件不会被当成工作目录里的文件');
await page.keyboard.type('mine', { delay: 10 });
await page.keyboard.press('Control+o');
await page.waitForTimeout(400);
await page.keyboard.press('Enter');
await page.waitForTimeout(800);
await page.keyboard.press('Control+x');
await settle();
await run('cat shadowed.txt');
check(await wait(/mine/), '保存进了当前目录');
check(await page.evaluate(() => new Promise((r) =>
  window.kernel.fs.readFile('/shadowed.txt', 'utf8', (e, d) => r(e ? 'ERR' : d)))) === 'ROOT\n',
  '根目录那个文件没被改动');

// ---- arrows, End, cut and paste --------------------------------------
await page.keyboard.type('nano /tmp/nano2.txt', { delay: 2 });
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);
await page.keyboard.type('one', { delay: 10 });
await page.keyboard.press('Enter');
await page.keyboard.type('two', { delay: 10 });
await page.keyboard.press('ArrowUp');
await page.keyboard.press('End');
await page.keyboard.type('!', { delay: 20 });
await page.waitForTimeout(300);
await page.keyboard.press('Control+o'); await page.keyboard.press('Enter');
await page.waitForTimeout(700);
await page.keyboard.press('Control+x');
await settle();
await run('cat /tmp/nano2.txt');
check(await wait(/one!/), '↑ + End 把光标移到行尾，而不是插入字母 A/F');
check(await wait(/two/), '两行都在');

// ---- search ----------------------------------------------------------
await page.keyboard.type('nano /tmp/nano2.txt', { delay: 2 });
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);
await page.keyboard.press('Control+w');
await page.keyboard.type('two', { delay: 20 });
await page.keyboard.press('Enter');
await page.waitForTimeout(600);
const afterSearch = await screen();
check(!/not found/.test(afterSearch), '^W 能在文件里找到 two');
await page.keyboard.press('Control+x');
await settle();

// ---- help screen -----------------------------------------------------
await page.keyboard.type('nano /tmp/nano2.txt', { delay: 2 });
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);
await page.keyboard.press('Control+g');
check(await wait(/Search forward/, 5000), '^G 打开帮助页');
await page.keyboard.press('Control+x');
await page.waitForTimeout(600);
check(await wait(/GNU nano 8\.7\.1/), '^X 关掉帮助回到编辑');
await page.keyboard.press('Control+x');
await settle();

// ---- unsaved changes are asked about ---------------------------------
await page.keyboard.type('nano /tmp/nano3.txt', { delay: 2 });
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);
await page.keyboard.type('unsaved', { delay: 10 });
await page.keyboard.press('Control+x');
check(await wait(/Save modified buffer\?/, 5000), '有改动时 ^X 会问是否保存');
await page.keyboard.press('n');
await settle();
check(!/Save modified buffer\?/.test(await screen()), '按 n 直接退出');
await run('cat /tmp/nano3.txt');
check(await wait(/No such file|not found|cannot open/i), '不保存就不会留下文件');

// ---- Chinese through the input box -----------------------------------
// Launch with the keyboard, type the Chinese in the IME box: that is the
// real workflow on a phone, and it also proves raw input and the paste
// path coexist.
await page.keyboard.type('nano /tmp/zh.txt', { delay: 2 });
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);
await page.click('#btn-ime');
await page.waitForTimeout(300);
await page.fill('#ime-input', '你好，世界');
await page.press('#ime-input', 'Enter');
await page.waitForTimeout(700);
check(await wait(/你好，世界/), '中文经输入框进入 nano 缓冲区');
// the IME box has the focus; ^O must go to nano, so hand it back first
await page.click('#term');
await page.waitForTimeout(200);
await page.keyboard.press('Control+o');
await page.waitForTimeout(400);
check(await wait(/Write to File:/, 5000), '中文保存时也弹写文件提示');
await page.keyboard.press('Enter');
await page.waitForTimeout(900);
await page.keyboard.press('Control+x');
check(await settle(10000), '中文会话正常退出（回到 shell 提示符）');
await page.click('#btn-ime');
await page.waitForTimeout(200);
await page.click('#term');
await page.waitForTimeout(200);
await run('cat /tmp/zh.txt');
check(await wait(/你好，世界/), '中文文件保存后被 cat 读回');

// ---- the pico alias --------------------------------------------------
await run('pico --version');
check(await wait(/GNU nano,? version 8\.7\.1/, 10000), 'pico 别名指向同一个程序');
await settle();

// ---- no leftovers ----------------------------------------------------
await settle();
if (!((await ttyState()).icanon)) {
  console.log('--- screen at end ---');
  console.log((await screen()).split('\n').slice(-10).join('\n'));
}
const last = await ttyState();
check(last.icanon && last.echo, '所有会话结束后终端状态正常 (' + JSON.stringify(last) + ')');
check(errors.length === 0, '没有页面异常' + (errors.length ? '：' + errors[0] : ''));

await browser.close();
console.log(fails ? 'nano: ' + fails + ' failure(s)' : 'nano: all checks passed');
process.exit(fails ? 1 : 0);
