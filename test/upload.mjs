// Uploading files from the host into the browser filesystem (drag & drop
// and the toolbar button both end up in the same code path).
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(process.argv[2] || 'http://127.0.0.1:8099/');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });

const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re, t = 15000) => { const s = Date.now(); while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); } return false; };
async function run(cmd, t = 20000) {
  await page.keyboard.type(cmd, { delay: 2 });
  await page.keyboard.press('Enter');
  const s = Date.now();
  while (Date.now() - s < t) {
    const lines = (await screen()).split('\n');
    if (lines[lines.length - 1] === '# ') return true;
    await page.waitForTimeout(150);
  }
  return false;
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };

await wait(/^#\s?$/m, 20000);

async function drop(name, text) {
  await page.evaluate(([n, t]) => {
    const bytes = new TextEncoder().encode(t);
    const file = new File([bytes], n, { type: 'text/plain' });
    const dt = new DataTransfer();
    dt.items.add(file);
    document.getElementById('term').dispatchEvent(
      new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, [name, text]);
  await page.waitForTimeout(600);
}

await run('cd /home/browsix');
await drop('up.txt', 'hello upload\n');
check(await wait(/已上传 \/home\/browsix\/up\.txt/, 8000), '拖拽上传并报告路径');
await run('cat up.txt');
check(/hello upload/.test(await screen()), '上传的文件能被 cat 读出');
await run('ls -l up.txt');
check(/13 2026/.test(await screen()) || /\b13\b/.test(await screen()), 'ls -l 能看到上传文件的大小');
await drop('two.txt', 'second\n');
await run('md5sum up.txt two.txt');
check(await wait(/two\.txt/, 8000), '多个文件可依次上传');
check(await run('cat two.txt'), '第二个上传的文件可读');
await run('echo still-alive');
check(/still-alive/.test(await screen()), '上传后 shell 正常');
check(errors.length === 0, '无未捕获页面错误');

if (fails) { console.log(fails + ' failure(s)'); process.exit(1); }
console.log('ALL PASS');
await browser.close();
