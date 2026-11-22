// The file tree panel on the right of the terminal.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1180, height: 700 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(process.argv[2] || 'http://127.0.0.1:8099/');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const wait = async (re, t = 15000) => { const s = Date.now(); while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); } return false; };
const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  return L.join('\n');
});
const rows = () => page.evaluate(() =>
  [...document.querySelectorAll('#tree-list .row')].map(r => r.textContent.trim()));
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };

await wait(/^#\s?$/m, 20000);
await page.waitForTimeout(1200);

check(await page.evaluate(() => document.getElementById('tree').classList.contains('open')), '文件树默认展开');
const root = await rows();
check(['bin', 'boot', 'dev', 'etc', 'home', 'tmp', 'usr'].every(n => root.some(r => r.includes(n))), '根目录条目齐全');
check(!root.some(r => r.includes('.deletedFiles.log')), '隐藏 OverlayFS 内部文件');

// expand /etc
await page.evaluate(() => {
  const r = [...document.querySelectorAll('#tree-list .row')].find(x => x.textContent.includes('etc'));
  if (r) r.click();
});
await page.waitForTimeout(700);
const etc = await rows();
check(etc.some(r => r.includes('passwd')) && etc.some(r => r.includes('motd')), '/etc 可展开');
check(/\d+B/.test(etc.find(r => r.includes('passwd')) || ''), '文件显示大小');

// click a file -> path lands in the prompt
await page.evaluate(() => {
  const r = [...document.querySelectorAll('#tree-list .row')].find(x => x.textContent.includes('passwd'));
  if (r) r.click();
});
await page.waitForTimeout(500);
check(/\/etc\/passwd/.test(await screen()), '点击文件把路径输入到终端');
await page.keyboard.press('Control+U');
await page.waitForTimeout(300);

// collapse
await page.evaluate(() => {
  const r = [...document.querySelectorAll('#tree-list .row')].find(x => x.textContent.includes('etc'));
  if (r) r.click();
});
await page.waitForTimeout(500);
check(!(await rows()).some(r => r.includes('passwd')), '/etc 可折叠');

// toggle
await page.click('#btn-tree');
await page.waitForTimeout(400);
check(!(await page.evaluate(() => document.getElementById('tree').classList.contains('open'))), '按钮可隐藏文件树');
await page.click('#btn-tree');
await page.waitForTimeout(400);
check(await page.evaluate(() => document.getElementById('tree').classList.contains('open')), '再点一次恢复');
check(errors.length === 0, '无未捕获页面错误');

if (fails) { console.log(fails + ' failure(s)'); process.exit(1); }
console.log('ALL PASS');
await browser.close();
