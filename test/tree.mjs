// The file tree panel: navigation, preview, and drop targets.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1180, height: 720 } });
const errors = [];
page.on('pageerror', e => { if (!/value is out of bounds/.test(e.message)) errors.push(e.message); });
await page.goto(process.argv[2] || (process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });

const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  return L.join('\n');
});
const wait = async (re, t = 15000) => { const s = Date.now(); while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); } return false; };
const rows = () => page.evaluate(() =>
  [...document.querySelectorAll('#tree-list .row')].map(r => r.textContent.trim()));
const clickRow = (needle) => page.evaluate((n) => {
  const r = [...document.querySelectorAll('#tree-list .row')].find(x => x.textContent.includes(n));
  if (!r) return false;
  r.click();
  return true;
}, needle);
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };

await wait(/^[#$]\s?$/m, 20000);
await page.waitForTimeout(1200);

check(await page.evaluate(() => document.getElementById('tree').classList.contains('open')), '文件树默认展开');
const root = await rows();
check(['bin', 'boot', 'dev', 'etc', 'home', 'tmp', 'usr'].every(n => root.some(r => r.includes(n))), '根目录条目齐全');
check(!root.some(r => r.includes('.deletedFiles.log')), '隐藏 OverlayFS 内部文件');

check(await clickRow('etc'), '/etc 可展开');
await page.waitForTimeout(700);
const etc = await rows();
check(etc.some(r => r.includes('passwd')) && etc.some(r => r.includes('motd')), '/etc 展开后列出文件');
check(/\d+B/.test(etc.find(r => r.includes('passwd')) || ''), '文件显示大小');

// single click -> preview
await clickRow('passwd');
await page.waitForTimeout(700);
check(await page.evaluate(() => document.getElementById('tree-preview').classList.contains('show')), '点击文件打开预览');
check(/root:x:0:0/.test(await page.evaluate(() => document.getElementById('preview-body').textContent)), '预览内容正确');
check(!/\/etc\/passwd/.test(await screen()), '单击不改动命令行');

// double click -> path into the prompt
await page.evaluate(() => {
  const r = [...document.querySelectorAll('#tree-list .row')].find(x => x.textContent.includes('passwd'));
  r.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
});
await page.waitForTimeout(500);
check(/\/etc\/passwd/.test(await screen()), '双击把路径输入到终端');
await page.keyboard.press('Control+U');
await page.waitForTimeout(300);

// collapse
await clickRow('etc');
await page.waitForTimeout(500);
check(!(await rows()).some(r => r.includes('passwd')), '/etc 可折叠');

// drop targeting: file row -> its parent directory
await clickRow('etc');
await page.waitForTimeout(500);
await page.evaluate(() => {
  const r = [...document.querySelectorAll('#tree-list .row')].find(x => x.textContent.trim().startsWith('motd'));
  const dt = new DataTransfer();
  dt.items.add(new File([new TextEncoder().encode('x')], 'beside-motd.txt', { type: 'text/plain' }));
  for (const t of ['dragover', 'drop'])
    r.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }));
});
await page.waitForTimeout(900);
check((await page.evaluate(() => document.getElementById('tree-toast').textContent)).includes('/etc'), '拖到文件上落到它所在目录');

// drop on a directory row -> into it, and it expands
await page.evaluate(() => {
  const r = [...document.querySelectorAll('#tree-list .row')].find(x => x.textContent.includes('home'));
  const dt = new DataTransfer();
  dt.items.add(new File([new TextEncoder().encode('z')], 'in-home.txt', { type: 'text/plain' }));
  for (const t of ['dragover', 'drop'])
    r.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }));
});
await page.waitForTimeout(1000);
check((await page.evaluate(() => document.getElementById('tree-toast').textContent)).includes('/home'), '拖到目录上落到该目录');
check((await rows()).some(r => r.includes('in-home.txt')), '目标目录自动展开');

// drop on blank area -> root
await page.evaluate(() => {
  const dt = new DataTransfer();
  dt.items.add(new File([new TextEncoder().encode('y')], 'at-root.txt', { type: 'text/plain' }));
  const el = document.getElementById('tree-list');
  for (const t of ['dragover', 'drop'])
    el.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }));
});
await page.waitForTimeout(900);
check((await page.evaluate(() => document.getElementById('tree-toast').textContent)).includes('→ /'), '拖到空白区落到根目录');

// preview is capped at 8 KiB and shows a hex dump for binaries
await page.evaluate(() => {
  const fs = window.kernel.fs;
  const big = new window.Buffer(20000);
  for (let i = 0; i < 20000; i++) big.writeUInt8((i % 94) + 33, i);
  fs.writeFileSync('/home/browsix/big.txt', big);
  const bin = new window.Buffer(512);
  for (let i = 0; i < 512; i++) bin.writeUInt8(i % 256, i);
  fs.writeFileSync('/home/browsix/bin.dat', bin);
});
await page.waitForTimeout(1600);
await page.evaluate(() => {
  const r = document.querySelector('#tree-list .row[data-path="/home/browsix/big.txt"]');
  if (r) r.click();
});
await page.waitForTimeout(600);
check(/前 8KB/.test(await page.evaluate(() => document.getElementById('preview-meta').textContent)), '大文件只预览前 8KB');
await page.evaluate(() => {
  const r = document.querySelector('#tree-list .row[data-path="/home/browsix/bin.dat"]');
  if (r) r.click();
});
await page.waitForTimeout(600);
const binBody = await page.evaluate(() => document.getElementById('preview-body').textContent);
check(/^[0-9a-f]{8}  [0-9a-f]{2} /m.test(binBody) && /\|/.test(binBody), '二进制文件显示 hex dump');
check(/hex/.test(await page.evaluate(() => document.getElementById('preview-meta').textContent)), '二进制预览标注 hex');

// the preview pane is resizable
const before = await page.evaluate(() => Math.round(document.getElementById('tree-preview').getBoundingClientRect().height));
const handle = await page.evaluate(() => {
  const r = document.getElementById('preview-resizer').getBoundingClientRect();
  return { x: r.x + 20, y: r.y + 3 };
});
await page.mouse.move(handle.x, handle.y);
await page.mouse.down();
await page.mouse.move(handle.x, handle.y - 100, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(400);
const after = await page.evaluate(() => Math.round(document.getElementById('tree-preview').getBoundingClientRect().height));
check(after > before + 50, `拖动可调整预览高度（${before} → ${after}）`);

// the panel width is draggable, and the terminal follows
const geomBefore = await page.evaluate(() => ({
  w: Math.round(document.getElementById('tree').getBoundingClientRect().width),
  cols: window.kernel.tty.cols,
}));
const grab = await page.evaluate(() => {
  const r = document.getElementById('tree-resizer').getBoundingClientRect();
  return { x: r.x + 3, y: r.y + 120 };
});
await page.mouse.move(grab.x, grab.y);
await page.mouse.down();
await page.mouse.move(grab.x - 120, grab.y, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(600);
const geomAfter = await page.evaluate(() => ({
  w: Math.round(document.getElementById('tree').getBoundingClientRect().width),
  cols: window.kernel.tty.cols,
}));
check(geomAfter.w > geomBefore.w + 80, `树宽度可拖动（${geomBefore.w} → ${geomAfter.w}）`);
check(geomAfter.cols < geomBefore.cols, `终端列数随之变化（${geomBefore.cols} → ${geomAfter.cols}）`);

// preview auto-wrap toggle
await page.evaluate(() => { const r = document.querySelector('#tree-list .row[data-path="/etc"]'); if (r) r.click(); });
await page.waitForTimeout(500);
await page.evaluate(() => { const r = document.querySelector('#tree-list .row[data-path="/etc/passwd"]'); if (r) r.click(); });
await page.waitForTimeout(600);
await page.click('#btn-preview-wrap');
await page.waitForTimeout(300);
check(await page.evaluate(() => getComputedStyle(document.getElementById('preview-body')).whiteSpace === 'pre-wrap'), '预览可切换自动换行');
await page.click('#btn-preview-wrap');
await page.waitForTimeout(300);
check(await page.evaluate(() => getComputedStyle(document.getElementById('preview-body')).whiteSpace === 'pre'), '再点一次恢复不换行');

// toggle
await page.click('#btn-tree');
await page.waitForTimeout(400);
check(!(await page.evaluate(() => document.getElementById('tree').classList.contains('open'))), '按钮可隐藏文件树');
await page.click('#btn-tree');
await page.waitForTimeout(400);
check(await page.evaluate(() => document.getElementById('tree').classList.contains('open')), '再点一次恢复');
check(errors.length === 0, '无未捕获页面错误' + (errors.length ? ': ' + errors[0] : ''));

if (fails) { console.log(fails + ' failure(s)'); process.exit(1); }
console.log('ALL PASS');
await browser.close();
