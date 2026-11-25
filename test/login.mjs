// The console login: prompt, roots with no password are refused, users
// with no password get in, users with one are asked.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });
await page.goto(process.argv[2] || (process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')));
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });

const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re, t = 15000) => { const s = Date.now(); while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(120); } return false; };
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
async function type(c, d = 30) { await page.keyboard.type(c, { delay: d }); }
async function line(c) { await type(c); await page.keyboard.press('Enter'); }

const prompts = async () => ((await screen()).match(/browsix login:/g) || []).length;
async function waitPrompts(n, t = 12000) {
  const s = Date.now();
  while (Date.now() - s < t) { if ((await prompts()) >= n) return true; await page.waitForTimeout(120); }
  return false;
}

check(await waitPrompts(1, 20000), '启动后显示登录提示符');

await line('root');
check(await wait(/Login refused: root has no password set/, 6000), '无密码的 root 被拒绝');
check(await waitPrompts(2), '被拒后重新提示登录');

await line('nosuchuser');
check(await wait(/Login incorrect/, 6000), '不存在的用户提示 Login incorrect');
await waitPrompts(3);

await line('browsix');
check(await wait(/Welcome to DSIX 1\.0 \(Amethyst\)!/, 8000), '无密码的 browsix 直接登录并显示 motd');
check(await wait(/^\$ $/m, 8000), '登录后出现 shell 提示符（普通用户是 $）');
check(!/Password:/.test(await screen()), '无密码时没有要求输入口令');

await line('id');
check(await wait(/uid=1000\(browsix\)/, 6000), '登录后的身份是 browsix');

// give browsix a password, then log in again
await line('passwd');
await wait(/New password:/, 6000);
await line('letmein');
await wait(/Retype new password:/, 6000);
await line('letmein');
check(await wait(/password updated successfully/, 6000), '设置口令成功');

await line('exit');
check(await waitPrompts(4), 'exit 回到登录提示符');
await page.waitForTimeout(500);

// a user with a password must be asked for it
await line('browsix');
await page.waitForTimeout(1500);          // prompt lands after two async reads
check(/Password:/.test(await screen()), '有口令的用户会要求 Password');
await line('wrong');
check(await wait(/Login incorrect/, 6000), '错误口令被拒绝');
await waitPrompts(5);
await page.waitForTimeout(500);

await line('browsix');
await page.waitForTimeout(1500);
await line('letmein');
const inShell = await wait(/[#$]\s*$/m, 10000);
if (!inShell) console.log('  screen:', JSON.stringify((await screen()).split('\n').slice(-6)));
check(inShell, '正确口令后进入 shell');

check(errors.length === 0, '无未捕获页面错误' + (errors.length ? ': ' + errors[0] : ''));

if (fails) { console.log(fails + ' failure(s)'); process.exit(1); }
console.log('ALL PASS');
await browser.close();
