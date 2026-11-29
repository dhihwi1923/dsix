// M9: the extended userland.
//
// Each case clears the screen first, so the assertion sees only that
// command's output (no stale matches, no interleaving races).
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

// run a command on a clean screen and return its output lines
async function run(cmd) {
  await page.keyboard.type('clear', { delay: 3 });
  await page.keyboard.press('Enter');
  await settle(8000);
  await page.keyboard.type(cmd, { delay: 3 });
  await page.keyboard.press('Enter');
  const finished = await settle(15000);
  const lines = (await screen()).split('\n');
  // drop the echoed command and the trailing prompt
  const out = lines.slice(1).filter(l => !/^[#$]\s?$/.test(l)).join('\n');
  return { out, finished };
}

async function expect(name, cmd, re, setup) {
  if (setup) { await page.keyboard.type(setup, { delay: 3 }); await page.keyboard.press('Enter'); await settle(8000); }
  const { out, finished } = await run(cmd);
  const ok = finished && re.test(out);
  console.log((ok ? 'PASS ' : 'FAIL ') + name);
  if (!ok) console.log('   out: ' + JSON.stringify(out.slice(0, 200)));
  if (!ok) fails++;
}

await wait(/^[#$]\s?$/m, 20000);

await expect('grep -c 计数', 'grep -c root /etc/passwd', /^1$/m);
await expect('grep -i 忽略大小写', 'grep -i BROWSIX /etc/passwd', /browsix:x/m);
await expect('grep -v 反向匹配', 'grep -v zz /etc/hostname', /browsix/);
await expect('grep 未命中返回 1', 'grep hostname /etc/passwd; echo rc=$?', /rc=1/);
await expect('grep -q 静默模式', 'echo hello | grep -q ell; echo rc=$?', /rc=0/);
await expect('grep -n 行号', 'grep -n browsix /etc/passwd', /^2:/m);

await expect('sort 默认', 'printf "b\\na\\nc\\n" | sort', /^a\nb\nc$/m);
await expect('sort -r 逆序', 'printf "b\\na\\nc\\n" | sort -r', /^c\nb\na$/m);
await expect('sort -n 数值排序', 'printf "10\\n9\\n100\\n" | sort -n', /^9\n10\n100$/m);
await expect('sort -u 去重', 'printf "a\\na\\nb\\n" | sort -u', /^a\nb$/m);

await expect('ls -l 长格式', 'ls -l /etc/passwd', /^[-d][rwx-]{9}\s+\d+\s+browsix\s+browsix\s+\d+\s+.+passwd$/m);
await expect('ls -a 显示点文件', 'ls -a /etc', /^\.$/m);
await expect('ls 多路径', 'ls -l /etc/hostname /etc/motd', /hostname[\s\S]*motd/);

await expect('sed s///', 'echo hello | sed s/hello/world/', /^world$/m);
await expect('sed -n Np', 'printf "a1\\nb2\\nc3\\n" | sed -n 2p', /^b2$/m);
await expect('sed Nd', 'printf "a\\nb\\nc\\n" | sed 2d', /^a\nc$/m);
await expect('sed 正则地址', 'printf "x\\ny\\n" | sed -n /y/p', /^y$/m);
await expect('sed 替换全部 s///g', 'echo aaa | sed s/a/b/g', /^bbb$/m);
await expect('sed 范围地址', 'printf "1\\n2\\n3\\n4\\n" | sed -n 2,3p', /^2\n3$/m);
await expect('sed 处理文件（而不是 stdin）', 'sed s/browsix/DSIX/ /etc/hostname', /^DSIX$/m);

await expect('cut -d -f', 'echo a:b:c | cut -d: -f2', /^b$/m);
await expect('cut -c 范围', 'echo abcdef | cut -c2-4', /^bcd$/m);
await expect('cut -f 列表', 'echo a:b:c:d | cut -d: -f1,3', /^a:c$/m);
await expect('uniq -c', 'printf "a\\na\\nb\\n" | uniq -c', /^\s+2 a\n\s+1 b$/m);
await expect('uniq -u', 'printf "a\\na\\nb\\n" | uniq -u', /^b$/m);

await expect('diff 变更范围', 'echo one > /tmp/d1.txt; echo two > /tmp/d2.txt; diff /tmp/d1.txt /tmp/d2.txt', /^1c1$/m);
await expect('diff 相同返回 0', 'diff /tmp/d1.txt /tmp/d1.txt; echo rc=$?', /rc=0/);

await expect('du -s', 'mkdir -p /tmp/m9/a && echo hello > /tmp/m9/a/f && du -s /tmp/m9', /^\d+\s+\/tmp\/m9$/m);
await expect('du -h', 'du -h /tmp/m9', /[0-9]+B|K|M/);
await expect('df 表头与数据行', 'df', /Filesystem[\s\S]*browsix\s+\d+\s+\d+\s+\d+\s+\/$/m);
await expect('mv 重命名', 'mkdir -p /tmp/mv && echo hi > /tmp/mv/a && mv /tmp/mv/a /tmp/mv/b && ls /tmp/mv', /^b$/m);
await expect('mv 覆盖多文件', 'mv /tmp/mv/b /tmp/mv/c && ls /tmp/mv', /^c$/m);
await expect('basename', 'basename /usr/bin/ls', /^ls$/m);
await expect('dirname', 'dirname /usr/bin/ls', /^\/usr\/bin$/m);
await expect('realpath', 'realpath /etc/../etc/passwd', /^\/etc\/passwd$/m);
await expect('md5sum', 'printf hello | md5sum', /^5d41402abc4b2a76b9719d911017c592/m);
// symlinks work now; hard links are refused with a reason
await expect('ln -s 建出链接', 'ln -s /etc/passwd /tmp/pw.link; readlink /tmp/pw.link', /^\/etc\/passwd$/m);
await expect('ln 硬链接给出明确理由', 'ln /etc/passwd /tmp/pw.hard', /hard links are not supported/);
await expect('wc -w', 'printf "a b c\\n" | wc -w | tr -d " "', /^3$/m);

// the shell must still be healthy
check(await run('echo m9-ok').then(r => /^m9-ok$/m.test(r.out)), '全部操作后 shell 正常');
check(errors.length === 0, '无未捕获页面错误' + (errors.length ? ': ' + errors[0].slice(0, 80) : ''));

await page.screenshot({ path: 'test/m9.png' });
console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failure(s)`);
await browser.close();
process.exit(fails === 0 && errors.length === 0 ? 0 : 1);
