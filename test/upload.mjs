// Uploading files from the host: terminal drops use the tree's last
// expanded directory, and nothing is echoed into the terminal.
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
    if (lines[lines.length - 1] === '# ' || lines[lines.length - 1] === '$ ') return true;
    await page.waitForTimeout(150);
  }
  return false;
}
const toast = () => page.evaluate(() => document.getElementById('tree-toast').textContent);
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };

await wait(/^[#$]\s?$/m, 20000);
await page.waitForTimeout(1000);

async function dropOn(selector, name, text) {
  await page.evaluate(([sel, n, t]) => {
    const bytes = new TextEncoder().encode(t);
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], n, { type: 'text/plain' }));
    const el = document.querySelector(sel);
    for (const type of ['dragover', 'drop'])
      el.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, [selector, name, text]);
  await page.waitForTimeout(800);
}

// drop on the terminal -> the directory the tree expanded last
await dropOn('#term', 'up.txt', 'hello upload\n');
check((await toast()).includes('已上传') && (await toast()).includes('/home/browsix'), '终端拖拽落在 shell 当前目录');
check(await run('cat /home/browsix/up.txt'), '文件可读');
check(/hello upload/.test(await screen()), '内容正确');
check(!/已上传/.test(await screen()), '终端没有回显上传信息');

// one more file, same target
await dropOn('#term', 'two.txt', 'second\n');
check(await run('cat /home/browsix/two.txt'), '第二个文件也可读');

// binary safety: bytes survive
await page.evaluate(() => {
  const dt = new DataTransfer();
  dt.items.add(new File([new Uint8Array([0, 1, 2, 250, 255])], 'bin.dat', { type: 'application/octet-stream' }));
  document.getElementById('term').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
});
await page.waitForTimeout(800);
check(await run('wc -c /home/browsix/bin.dat'), '二进制文件按字节写入');
check(/^\s*5$/m.test(await screen()), '大小是 5 字节');

// the target follows the shell: cd somewhere, drop, it lands there
await run('cd /tmp');
await dropOn('#term', 'cwd.txt', 'in tmp\n');
check((await toast()).includes('/tmp'), '上传目标跟着 shell 的 cwd 走');
check(await run('cat /tmp/cwd.txt'), '切到 /tmp 后拖进去的文件在 /tmp');
check(/in tmp/.test(await screen()), '内容正确');
await run('cd /home/browsix');

await run('echo still-alive');
check(/still-alive/.test(await screen()), '上传后 shell 正常');
check(errors.length === 0, '无未捕获页面错误');

if (fails) { console.log(fails + ' failure(s)'); process.exit(1); }
console.log('ALL PASS');
await browser.close();
