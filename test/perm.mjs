// Real permission bits: modes are stored, shown, enforced and persisted.
//
// The point of this suite is that the mode is not decoration: `chmod 644`
// on a program stops it from running, a 0700 directory keeps another
// account out, and the numbers survive a reload.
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
// the last command's screen text, for regex checks
async function out(cmd, re, t) {
  await run(cmd, t);
  const s = await screen();
  const ok = re ? re.test(s) : true;
  if (!ok) console.log('   --- screen ---\n' + s.split('\n').slice(-6).join('\n'));
  return ok;
}

await boot();
await run('cd /tmp');

// ---------------------------------------------------------------- shown
check(await out('ls -l /usr/bin/ls', /-rwxr-xr-x\s+1\s+browsix\s+browsix/), 'ls -l 显示 0755 和属主');
check(await out('ls -l /etc/passwd', /-rw-r--r--\s+1\s+browsix/), '普通文件是 0644');
check(await out('ls -ld /root', /drwx------\s+\d+\s+root\s+root/), '/root 是 0700 root');
check(await out('ls -l /etc/shadow', /-rw-------\s+1\s+root\s+root/), '/etc/shadow 是 0600 root');

// ---------------------------------------------------------------- chmod
await run('echo hi > mode.txt');
check(await out('chmod 600 mode.txt; ls -l mode.txt', /-rw-------/), 'chmod 600');
check(await out('chmod u+x mode.txt; ls -l mode.txt', /-rwx------/), 'chmod u+x');
check(await out('chmod go+r mode.txt; ls -l mode.txt', /-rwxr--r--/), 'chmod go+r');
check(await out('chmod a=r mode.txt; ls -l mode.txt', /-r--r--r--/), 'chmod a=r 清掉写位');
check(await out('chmod 644 mode.txt; ls -l mode.txt', /-rw-r--r--/), 'chmod 644 恢复');
check(/chmod: invalid mode/.test(await (async () => { await run('chmod 999 mode.txt', 8000); return screen(); })()),
  '非法模式被拒绝');

// -------------------------------------------------------- execute bit
await run('cp /usr/bin/hello-w hw');
check(await out('ls -l hw', /-rwxr-xr-x/), 'cp 保留可执行位');
await run('chmod 644 hw');
check(await out('test -x hw; echo "x=$?"', /x=1/), 'test -x 对 0644 失败');
check(await out('./hw', /not found|Permission denied/), '0644 的程序不能运行');
await run('chmod 755 hw');
check(await out('./hw', /hello, world/), 'chmod 755 之后能运行');
check(await out('su -c "chmod 644 /tmp/hw"; ./hw', /not found|Permission denied/), 'root 去掉 x 位后同样不能运行');

// -------------------------------------------------------- access(2)
await run('touch acc.txt; chmod 640 acc.txt');
check(await out('test -r acc.txt; echo "r=$?"; test -w acc.txt; echo "w=$?"', /r=0\s+w=0/), '属主 r/w 都可');
check(await out('test -x acc.txt; echo "x=$?"', /x=1/), '0640 不可执行');

// -------------------------------------------------------- enforcement
await run('su -c "echo top-secret > /root/secret.txt; chmod 600 /root/secret.txt; chmod 700 /root"');
check(await out('cat /root/secret.txt', /Permission denied/), '0700 目录挡住别人');
check(await out('ls /root', /Permission denied/), '读不了目录');
check(await out('su -c "cat /root/secret.txt"', /top-secret/), 'root 能读');
await run('su -c "chmod 711 /root"');
check(await out('ls /root', /Permission denied/), '0711 不能列目录但有搜索权');
check(await out('cat /root/secret.txt', /Permission denied/), '0711+0600 仍然读不到');
await run('su -c "chmod 755 /root; chmod 644 /root/secret.txt"');
check(await out('cat /root/secret.txt', /top-secret/), '放开之后读到了');
await run('su -c "chmod 700 /root; chmod 600 /root/secret.txt"');

// chmod 别人的文件
await run('su -c "echo x > /tmp/owned.txt"');
check(await out('chmod 777 owned.txt', /Operation not permitted/),
  '不能 chmod 别人的文件');
check(await out('ls -l owned.txt', /-rw-r--r--\s+1\s+root\s+root/), 'root 创建的文件属主是 root');

// -------------------------------------------------------- umask
check(await out('umask', /^0022$/m), 'umask 是 0022');
check(await out('echo x > um.txt; ls -l um.txt', /-rw-r--r--/), '新文件 0644');
check(await out('mkdir umd; ls -ld umd', /drwxr-xr-x/), '新目录 0755');
check(await out('mkdir -m 700 priv; ls -ld priv', /drwx------/), 'mkdir -m 700');
check(await out('chmod 700 umd; ls -ld umd', /drwx------/), '目录也能 chmod');

// -------------------------------------------------------- persistence
await run('chmod 640 mode.txt');
await run('ln -s /etc/hostname l1; ln -s l1 l2');
await page.waitForTimeout(2500);
await boot();
await run('cd /tmp');
check(await out('ls -l mode.txt', /-rw-r-----/), '重载后 mode 还在');
check(await out('ls -l l2', /lrwxrwxrwx.*l2 -> l1/), '重载后软链还在');
check(await out('readlink -f l2', /^\/etc\/hostname$/m), '重载后能解析');

const real = errors.filter(e => !/value is out of bounds/.test(e));
check(real.length === 0, '无未捕获页面错误' + (real.length ? ': ' + real[0] : ''));

console.log(fails ? fails + ' 项失败' : '全部通过');
await browser.close();
process.exit(fails ? 1 : 0);
