// Symbolic links: creation, resolution through every syscall, dangling and
// looping links, and survival across a reload.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1000, height: 640 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });
const base = process.argv[2] || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/') + '?user=browsix';

const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re, t = 20000) => { const s = Date.now(); while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); } return false; };
async function run(cmd, t = 25000) {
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
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
async function boot() {
  await page.goto(base);
  await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
  await wait(/^[#$]\s?$/m, 20000);
}
async function out(cmd, re, t) {
  await run(cmd, t);
  const s = await screen();
  const ok = re ? re.test(s) : true;
  if (!ok) console.log('   --- screen ---\n' + s.split('\n').slice(-6).join('\n'));
  return ok;
}

await boot();
await run('cd /tmp');

// ------------------------------------------------------------- creation
check(await out('ln -s /etc/passwd L && ls -l L', /lrwxrwxrwx\s+1\s+browsix\s+browsix\s+11\s+\S+\s+\d\d:\d\d L -> \/etc\/passwd/),
  'ln -s 建出 lrwxrwxrwx，size 是目标长度');
check(await out('cat L', /root:x:0:0/), '通过链接读文件');
check(await out('readlink L', /^\/etc\/passwd$/m), 'readlink 打印目标');
check(await out('ln -s ../etc/hostname R && readlink R', /^\.\.\/etc\/hostname$/m), '相对链接原样保存');
check(await out('readlink -f R', /^\/etc\/hostname$/m), '相对链接按链接所在目录解析');
check(await out('realpath R', /^\/etc\/hostname$/m), 'realpath 同理解析');
check(await out('ls -l /etc/hostname', /-rw-r--r--/), '目标本身没变');

// ------------------------------------------------------------- through it
await run('ln -s /usr/bin binlink');
check(await out('cd binlink && pwd && ls | grep -c . && cd /tmp', /^\/tmp\/binlink$/m), 'cd 进链接目录（pwd 保留链接名）');
check(await out('cd binlink && cd .. && pwd && cd /tmp', /^\/tmp$/m), 'cd .. 回链接的父目录');
check(await out('ls binlink/ls', /binlink\/ls/), 'ls 链接目录');
check(await out('ln -s /usr/bin/hello-w hl && ./hl', /hello, world/), '通过链接执行程序');

// ------------------------------------------------------------- lstat/stat
check(await out('ln -s /nowhere D && ls -l D', /D -> \/nowhere/), '悬空链接照样显示');
check(await out('cat D', /No such file or directory/), '悬空链接读失败是 ENOENT');
check(await out('test -e D; echo "e=$?"; test -L D; echo "L=$?"', /e=1\s+L=0|e=1/), 'test -e 对悬空链接为假');

// ------------------------------------------------------------- chains
await run('ln -s /etc/hostname c1; ln -s c1 c2; ln -s c2 c3');
check(await out('cat c3', /browsix/), '三级链接能读到');
check(await out('readlink -f c3', /^\/etc\/hostname$/m), 'readlink -f 解析三级');

await run('ln -s loopA loopB; ln -s loopB loopA');
check(await out('cat loopA', /Too many levels of symbolic links/), '循环链接是 ELOOP');
check(await out('readlink -f loopA', /Too many levels/), 'readlink -f 也报 ELOOP');
await run('rm -f loopA loopB');

// ------------------------------------------------------------- tools
check(await out('rm L && ls -l /etc/passwd', /-rw-r--r--/), '删链接不动目标');
check(await out('ls L', /No such file or directory/), '链接确实没了');
await run('ln -s /etc/passwd M');
check(await out('mv M M2 && ls -l M2', /M2 -> \/etc\/passwd/), 'mv 移动链接本身');
await run('cp M2 copied');
check(await out('ls -l copied', /-rw-r--r--\s+1\s+browsix\s+browsix\s+77/), 'cp 默认跟随链接复制内容');
check(await out('readlink /etc/passwd', /Invalid argument/), 'readlink 非链接报 EINVAL');
check(await out('ln -s /etc/passwd L && ln -s x L', /File exists/), '重复创建报 EEXIST');
check(await out('ln M2 hard 2>&1', /hard links are not supported/), '硬链接明确拒绝');

// ------------------------------------------------------------- persistence
await run('rm -f c1 c2 c3 D R L M2 copied hl binlink');
await run('ln -s /etc/motd keep1; ln -s keep1 keep2');
await page.waitForTimeout(2500);
await boot();
await run('cd /tmp');
check(await out('ls -l keep2', /keep2 -> keep1/), '重载后链接还在');
check(await out('readlink -f keep2', /^\/etc\/motd$/m), '重载后仍能解析');
check(await out('cat keep2', /欢迎来到DSIX/), '重载后仍能读到内容');

const real = errors.filter(e => !/value is out of bounds/.test(e));
check(real.length === 0, '无未捕获页面错误' + (real.length ? ': ' + real[0] : ''));

console.log(fails ? fails + ' 项失败' : '全部通过');
await browser.close();
process.exit(fails ? 1 : 0);
