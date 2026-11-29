// New userland tools: ps, kill, env, which, date, sleep, seq, tr, tail.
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

check(await run('ps', /PID\s+PPID\s+PGID\s+STAT/), 'ps 输出表头（含进程组）');
// `/proc/ps` is generated on read and occasionally comes back empty
// on the very first open after boot; a retry is what a user would do.
let sawShell = await wait(/\/bin\/sh/m, 4000);
if (!sawShell) {
  await run('ps', /PID\s+PPID\s+PGID\s+STAT/);
  sawShell = await wait(/\/bin\/sh/m, 6000);
}
check(sawShell, 'ps 能看到 shell 进程');
check(await run('env', /USER=browsix/m), 'env 打印环境变量');
check(await run('which ls', /\/usr\/bin\/ls/), 'which 找到命令');
check(await run('which no-such-cmd; echo "rc=$?"', /rc=1/), 'which 找不到时返回 1');
check(await run('seq 3', /^1\n2\n3$/m), 'seq 3');
check(await run('seq 2 2 6', /^2\n4\n6$/m), 'seq 2 2 6');
check(await run('echo abc | tr a-z A-Z', /^ABC$/m), 'tr 大小写转换');
check(await run('echo hello | tr -d l', /^heo$/m), 'tr -d 删除字符');
check(await run('date', /^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}$/m), 'date 输出 ISO 时间');
check(await run('sleep 0.3; echo slept', /^slept$/m), 'sleep 可用');
check(await run('time sleep 0.4', /^real 0m0\.[3-9][0-9]*s$/m), 'time 报告真实耗时');
check(await run('time -p sleep 0.2', /^real 0\.[12][0-9]*$/m), 'time -p 用 POSIX 格式');
check(await run('time false; echo "rc=$?"', /rc=1/m), 'time 透传退出码');
check(await run('time no-such-cmd; echo "rc=$?"', /time: no-such-cmd: not found\nrc=127/m), 'time 找不到命令退出 127');
await run('time true; ps');
check(!/zombie/m.test(await screen()), 'time 的子进程被回收（无僵尸）');
check(await run('printf "a\\nb\\nc\\n" > /tmp/t.txt; tail -2 /tmp/t.txt', /^b\nc$/m), 'tail -2');
check(await run('uname', /DSIX\s*$/m), 'uname 默认只打印 sysname');
check(await run('uname -s', /DSIX\s*$/m), 'uname -s');
check(await run('uname -n', /browsix\s*$/m), 'uname -n 是主机名');
check(await run('uname -r', /[0-9]+\.[0-9]+-[a-z]+-[0-9a-f]+\s*$/m), 'uname -r 带提交号');
check(await run('uname -v', /\d{4}-\d{2}-\d{2}T[0-9:]+[+-]\d{2}:\d{2}\s*$/m), 'uname -v 是提交时间戳');
check(await run('uname -m', /wasm\/js\s*$/m), 'uname -m');
check(await run('uname -o', /DSIX\s*$/m), 'uname -o');
check(await run('uname -a', /#?\s*DSIX browsix [0-9]+\.[0-9]+-[a-z]+-[0-9a-f]+ \S+ wasm\/js DSIX\s*$/m), 'uname -a 六项齐全且顺序正确');
check(await run('uname -sr', /#?\s*DSIX [0-9]+\.[0-9]+-[a-z]+-[0-9a-f]+\s*$/m), 'uname 可组合选项');
check(await run('cal 9 1752', /1\s+2\s+14\s+15\s+16/m), 'cal 1752 年 9 月 2 号后直接跳到 14 号');
check(await run('cal 9 1752 | grep -c 13', /^0$/m), 'cal 1752 年 9 月没有 3–13 号');
check(await run('cal 2 1700 | tail -1', /29$/m), '1700 年 2 月按儒略历有 29 号');
check(await run('cal 2 1900 | tail -1', /28$/m), '1900 年 2 月按格里高利历没有 29 号');
check(await run('ls -l /dev/ttyS0', /^crw\S*\s+\d+\s+\S+\s+\S+\s+4,\s*64/m), '/dev/ttyS0 是字符设备 4,64');
check(await run('head -2 /dev/ttyS0', /DSIX kernel .* booting/m), '/dev/ttyS0 能读到内核启动日志');
check(await run('head -2 /dev/ttyS0 | wc -l', /^2$/m), '/dev/ttyS0 读到的是完整行');
check(await run('ls /usr/local', /bin[\s\S]*lib[\s\S]*share/), '/usr/local 存在且有 bin/lib/share');
check(await run('echo $PATH', /\/usr\/local\/bin/), 'PATH 包含 /usr/local/bin');
check(await run('cp /usr/bin/hello-w /usr/local/bin/localtool && localtool', /hello, world/m), '/usr/local/bin 里的文件可直接执行');
await run('echo before-reset-mark');
await run('stty -echo');
check(await page.evaluate(() => window.kernel.tty.echo === false), 'stty -echo 关掉回显');
// typed blind: reset must work with echo off
await page.keyboard.type('reset', { delay: 15 });
await page.keyboard.press('Enter');
await page.waitForTimeout(1300);
check(await page.evaluate(() => window.kernel.tty.echo === true &&
  window.kernel.tty.icanon === true && window.kernel.tty.isig === true), 'reset 恢复 stty 属性');
check(!(await screen()).includes('before-reset-mark'), 'reset 清空了屏幕');
check(await run('echo after-reset-mark', /after-reset-mark/), 'reset 之后 shell 正常');
check(await run('tty', /\/dev\/tty\s*$/m), 'tty 打印设备名');
check(await run('uptime', /^\s*\d\d:\d\d:\d\d up /m), 'uptime 格式正确');
check(await run('id', /uid=1000\(browsix\)/), 'id 是普通用户');
check(await run('whoami', /^browsix$/m), 'whoami 是 browsix');
check(await run('su -c "id"', /uid=0\(root\) gid=0\(root\)/), 'su 切换到 root');
check(await run('su -c "whoami"', /^root$/m), 'su -c 里 whoami 是 root');
check(await run('su -c "cat /proc/self/status" | head -8', /Uid:\s+0\s/m), 'root 进程的 /proc 状态是 uid 0');
check(await run('su nosuchuser', /does not exist/m), 'su 不存在的用户会报错');
check(await run('passwd root; echo "rc=$?"', /rc=1/m), '普通用户不能改 root 密码');
await run('su -c "echo root: > /etc/shadow; echo browsix: >> /etc/shadow"');
check(await run('cat /etc/shadow', /Permission denied/m), '/etc/shadow 是 0600 root，普通用户读不到');
check(await run('su -c "cat /etc/shadow"', /root:\s*$/m), 'root 能读到 /etc/shadow');
check(await run('id', /uid=1000/), 'id');
check(await run('whoami', /^browsix$/m), 'whoami');
// kill: a background sleep, then kill it through /proc/kill.
// Ask the shell for the job's pid ($!) instead of guessing from the task
// table: with a parallel suite the newest pid can belong to another
// command that is already on its way out.
await page.keyboard.type('sleep 30 & echo PID=$!', { delay: 3 });
await page.keyboard.press('Enter');
let bgpid = 0;
const pidRe = /PID=(\d+)/g;
for (let i = 0; i < 60 && !bgpid; i++) {
  const m = [...(await screen()).matchAll(pidRe)].pop();
  if (m) bgpid = Number(m[1]);
  if (!bgpid) await page.waitForTimeout(150);
}
check(bgpid > 0, '后台 sleep 已启动（pid ' + bgpid + '）');
if (bgpid) {
  await page.keyboard.type('kill -9 ' + bgpid, { delay: 3 });
  await page.keyboard.press('Enter');
  let gone = false;
  for (let i = 0; i < 40 && !gone; i++) {
    gone = await page.evaluate((pid) => !(pid in window.kernel.tasks), bgpid);
    if (!gone) await page.waitForTimeout(150);
  }
  check(gone, 'kill -9 通过 /proc/kill 终止进程');
} else {
  fails++;
}
await settle();

check(await run('echo tools-ok', /^tools-ok$/m), '全部操作后 shell 仍正常');
check(errors.length === 0, '无未捕获页面错误');

await page.screenshot({ path: 'test/tools.png' });
console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failure(s)`);
await browser.close();
process.exit(fails === 0 && errors.length === 0 ? 0 : 1);
