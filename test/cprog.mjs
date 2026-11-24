// C programs: compiled by Emscripten to JavaScript, linked against the
// Browsix host layer, run as ordinary processes.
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
async function settle() {
  const before = await promptCount();
  const s = Date.now();
  while (Date.now() - s < 15000) { if (await promptCount() > before) return true; await page.waitForTimeout(120); }
  return false;
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
async function run(cmd, expect) {
  await page.keyboard.type(cmd, { delay: 3 });
  await page.keyboard.press('Enter');
  const ok = expect ? await wait(expect) : await settle();
  if (!ok) console.log('  screen tail:', JSON.stringify((await screen()).split('\n').slice(-4)));
  return ok;
}

await wait(/^[#$]\s?$/m, 20000);

check(await run('hello-c', /^hello, world$/m), 'C hello 打印到 stdout');
check(await run('hello-c browsix', /^hello, browsix$/m), 'C argc/argv 正确');
check(await run('hello-c 世界', /^hello, 世界$/m), 'C argv 支持 UTF-8');
check(await run('cat-c /etc/passwd', /^root:x:0:0:root:\/root:\/bin\/sh$/m), 'C fopen/fread 读真实文件');
check(await run('cat-c /etc/passwd | wc -l', /^\s*2$/m), 'C 程序的输出能进管道');
check(await run('hello-c | cat | cat', /^hello, world$/m), 'C 程序作为管道中间段');
check(await run('cat-c /nope; echo "rc=$?"', /cat: \/nope: No such file or directory\nrc=1/m), 'C errno 与文案正确');
check(await run('cat-c /etc/hostname /etc/hostname | wc -l', /^\s*2$/m), '多个文件参数');
// real WebAssembly (same C source, WASI imports, no wasm2js)
check(await run('hello-w', /^hello, world$/m), 'wasm hello 打印到 stdout');
check(await run('hello-w pipes', /hello, pipes/), 'wasm 程序拿到 argv');
check(await run('hello-w | wc -w', /^\s*2$/m), 'wasm 程序的输出能进管道');

await run('ps');
check(!/zombie/m.test(await screen()), 'C 进程退出后被回收（无僵尸）');
await wait(/^[#$] $/m, 12000);   // let ps finish before typing again
await page.keyboard.type('echo cprog-ok', { delay: 3 });
await page.keyboard.press('Enter');
const alive = await wait(/cprog-ok\s*$/m, 12000);
if (!alive) console.log('  tail:', JSON.stringify((await screen()).split('\n').slice(-6)));
check(alive, '操作后 shell 仍正常');
check(errors.length === 0, '无未捕获页面错误');

if (fails) { console.log(fails + ' failure(s)'); process.exit(1); }
console.log('ALL PASS');
await browser.close();
