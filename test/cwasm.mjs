// C tools compiled to WebAssembly (the "<name>-w" binaries) must behave
// like the JavaScript ones.  Each case runs both and diffs the output.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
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
const promptCount = async () => (await screen()).split('\n').filter(l => /^[#$]\s?$/.test(l)).length;
async function settle(t = 15000) {
  const before = await promptCount();
  const s = Date.now();
  while (Date.now() - s < t) { if (await promptCount() > before) return true; await page.waitForTimeout(120); }
  return false;
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };

await wait(/^[#$]\s?$/m, 20000);

// Each case: run `a` and `b`, then cmp in-system.  diff prints nothing when
// the files are identical.
const cases = [
  ['wc -l', 'wc-w -l /etc/passwd /etc/motd', 'wc -l /etc/passwd /etc/motd'],
  ['wc', 'wc /etc/passwd', 'wc-w /etc/passwd'],
  ['grep -n', 'grep -n browsix /etc/passwd', 'grep-w -n browsix /etc/passwd'],
  ['grep -c', 'grep -c : /etc/passwd', 'grep-w -c : /etc/passwd'],
  ['grep -v', 'grep -v browsix /etc/passwd', 'grep-w -v browsix /etc/passwd'],
  ['grep -i', 'grep -i BROWSIX /etc/passwd', 'grep-w -i BROWSIX /etc/passwd'],
  ['head -n', 'head -n 1 /etc/passwd', 'head-w -n 1 /etc/passwd'],
  ['tail -n', 'tail -n 1 /etc/passwd', 'tail-w -n 1 /etc/passwd'],
  ['head -c', 'head -c 20 /etc/motd', 'head-w -c 20 /etc/motd'],
  ['sort', 'sort /etc/passwd', 'sort-w /etc/passwd'],
  ['sort -r', 'sort -r /etc/passwd', 'sort-w -r /etc/passwd'],
  ['cut -d', 'cut -d: -f1 /etc/passwd', 'cut-w -d: -f1 /etc/passwd'],
  ['cut -c', 'cut -c1-5 /etc/passwd', 'cut-w -c1-5 /etc/passwd'],
  ['tr', 'tr a-z A-Z < /etc/hostname', 'tr-w a-z A-Z < /etc/hostname'],
  ['uniq -c', 'printf "a\\na\\nb\\n" | uniq -c', 'printf "a\\na\\nb\\n" | uniq-w -c'],
  ['seq', 'seq 3', 'seq-w 3'],
  ['cat', 'cat /etc/passwd', 'cat-w /etc/passwd'],
];

for (const [label, js, c] of cases) {
  await page.keyboard.type(`${js} > /tmp/a`, { delay: 2 });
  await page.keyboard.press('Enter');
  await settle();
  await page.keyboard.type(`${c} > /tmp/b`, { delay: 2 });
  await page.keyboard.press('Enter');
  await settle();
  await page.keyboard.type('diff /tmp/a /tmp/b; echo "rc=$?"', { delay: 2 });
  await page.keyboard.press('Enter');
  const ok = await wait(/rc=\d+/, 15000);
  const tail = (await screen()).split('\n').slice(-3).join(' | ');
  check(ok && /rc=0/.test(await screen()), `C 版 ${label} 与 JS 版一致（${tail}）`);
}

// pipeline with two C tools
await page.keyboard.type('cat-w /etc/passwd | wc-w -l', { delay: 2 });
await page.keyboard.press('Enter');
let pipeOk = false;
for (let i = 0; i < 100 && !pipeOk; i++) {
  pipeOk = /(^|\n)[#$]?\s*2\s*(\n|$)/.test(await screen());
  if (!pipeOk) await page.waitForTimeout(150);
}
if (!pipeOk) console.log('  screen:', JSON.stringify((await screen()).split('\n').slice(-6)));
check(pipeOk, '两个 C 工具串成管道');
check(errors.length === 0, '无未捕获页面错误');

if (fails) { console.log(fails + ' failure(s)'); process.exit(1); }
console.log('ALL PASS');
await browser.close();
