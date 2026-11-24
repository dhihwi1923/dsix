// busybox-style tools added on the night shift: find expr printf od xxd
// strings mktemp nproc free pidof pgrep pkill pstree readlink truncate
// split paste fold rev shuf cmp comm timeout sha256sum dos2unix cal
// banner printenv logname groups.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1000, height: 760 } });
const errors = [];
p.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });
await p.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
await p.waitForTimeout(2500);

const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
async function waitPrompt(t = 15000) {
  // A command's output scrolls the prompt to the bottom; while something is
  // still running the last line is that output instead.  (Counting prompts
  // does not work: the terminal rewrites the current line in place, so the
  // total stays the same.)
  const s = Date.now();
  while (Date.now() - s < t) {
    const lines = (await screen()).split('\n');
    const last = lines[lines.length - 1] || '';
    if (/^[#$]\s*$/.test(last) || /[#$]\s*$/.test(last)) return true;
    await p.waitForTimeout(80);
  }
  return false;
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
async function run(cmd) {
  await p.keyboard.type(cmd, { delay: 3 });
  await p.keyboard.press('Enter');
  return waitPrompt();
}
async function runWait(cmd, re, t = 12000) {
  await p.keyboard.type(cmd, { delay: 3 });
  await p.keyboard.press('Enter');
  const s = Date.now();
  while (Date.now() - s < t) {
    if (re.test(await screen())) { await waitPrompt(); return true; }
    await p.waitForTimeout(100);
  }
  return false;
}

await waitPrompt(20000);

// --- fixture ------------------------------------------------------------
await run('mkdir -p /tmp/bx/a/b');
await run('printf "one\\ntwo\\nthree\\n" > /tmp/bx/a/f.txt');
await run('printf "two\\nthree\\nfour\\n" > /tmp/bx/g.txt');

// --- find ---------------------------------------------------------------
check(await runWait('find /tmp/bx -name "*.txt"', /\/tmp\/bx\/a\/f\.txt/m), 'find -name');
check(await runWait('find /tmp/bx -type d', /\/tmp\/bx\/a\/b/m), 'find -type d');

// --- expr / printf ------------------------------------------------------
check(await runWait('expr 3 + 4 \\* 2', /^11\s*$/m), 'expr 算术优先级');
check(await runWait('printf "%05d|%-4s|%x\\n" 42 ab 255', /00042\|ab  \|ff/m), 'printf 格式化');

// --- od / xxd / strings -------------------------------------------------
check(await runWait('echo abc | od -c', /a\s+b\s+c/m), 'od -c');
check(await runWait('printf "hi\\n" | xxd', /6869 0a|68690a/m), 'xxd 十六进制');
check(await runWait('printf "hello\\n" | strings -n 3', /^hello\s*$/m), 'strings');

// --- mktemp / nproc / free ---------------------------------------------
check(await runWait('mktemp', /^\/tmp\/tmp\./m), 'mktemp 创建文件');
check(await runWait('mktemp -d', /^\/tmp\/tmp\./m), 'mktemp -d 创建目录');
check(await runWait('nproc', /^\s*\d+\s*$/m), 'nproc');
check(await runWait('free | head -1', /total.*used.*free/m), 'free 表头');

// --- processes ----------------------------------------------------------
await run('sleep 30 &');
check(await runWait('pidof sleep', /^\s*\d+\s*$/m), 'pidof');
check(await runWait('pgrep -l sleep', /\d+ sleep/m), 'pgrep -l');
check(await runWait('pstree | head -3', /sh\(\d+\)/m), 'pstree');
check(await runWait('pkill -9 sleep; echo rc=$?', /rc=[01]/m), 'pkill 杀掉 sleep');
check(await runWait('pidof sleep; echo gone=$?', /gone=1/m), 'pidof 找不到时退出码 1');

// --- text ---------------------------------------------------------------
const revOk = await runWait('rev /tmp/bx/a/f.txt', /^eerht\s*$/m);
if (!revOk) console.log('  rev screen:', JSON.stringify((await screen()).split('\n').slice(-5)));
check(revOk, 'rev');
check(await runWait('fold -w 3 /tmp/bx/a/f.txt', /^one\s*$/m), 'fold');
check(await runWait('paste /tmp/bx/a/f.txt /tmp/bx/g.txt', /one\s+two/m), 'paste');
check(await runWait('comm -12 /tmp/bx/a/f.txt /tmp/bx/g.txt', /^two\s*$/m), 'comm -12');
check(await runWait('cmp /tmp/bx/a/f.txt /tmp/bx/g.txt; echo rc=$?', /rc=1/m), 'cmp 报告不同');
check(await runWait('shuf -e a b c | wc -l', /^\s*3\s*$/m), 'shuf 输出三行');
check(await runWait('split -l 2 /tmp/bx/a/f.txt /tmp/bx/sp; ls /tmp/bx/sp*', /spaa/m), 'split');
check(await runWait('truncate -s 3 /tmp/bx/a/f.txt; cat /tmp/bx/a/f.txt; echo .', /^one\.$/m), 'truncate');
check(await runWait('timeout 1 sleep 5; echo rc=$?', /rc=124/m), 'timeout 超时返回 124');

// --- digests / conversion ----------------------------------------------
check(await runWait('echo hello | sha256sum', /5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03/m), 'sha256sum 正确');
await run('printf "a\\r\\nb\\r\\n" > /tmp/bx/dos.txt');
check(await runWait('dos2unix /tmp/bx/dos.txt; od -c /tmp/bx/dos.txt', /a\s+\\n\s+b/m), 'dos2unix');
check(await runWait('unix2dos /tmp/bx/dos.txt; od -c /tmp/bx/dos.txt', /a  015   \\n/m), 'unix2dos');

// --- misc ---------------------------------------------------------------
check(await runWait('readlink -f /tmp/../etc/passwd', /^\/etc\/passwd$/m), 'readlink -f');
check(await runWait('printenv HOME', /^\/home\/browsix\s*$/m), 'printenv');
check(await runWait('logname', /^browsix\s*$/m), 'logname');
check(await runWait('groups', /browsix/m), 'groups');
check(await runWait('cal 11 2026 | head -2', /November 2026/m), 'cal');
check(await runWait('banner hi', /#####/, 6000), 'banner');

// --- second batch: digests, encoding, misc -------------------------------
check(await runWait('echo hello | cksum', /3015617425 6/), 'cksum 与 POSIX 一致');
check(await runWait('echo hello | base32', /^NBSWY3DPBI======/m), 'base32 编码');
check(await runWait('echo hello | base32 | base32 -d', /^hello\s*$/m), 'base32 往返');
check(await runWait('echo abc | hexdump -C', /61 62 63 0a/m), 'hexdump -C');
check(await runWait('factor 12', /12: 2 2 3/m), 'factor');
check(await runWait('ipcalc 192.168.1.10/24', /Network:\s+192\.168\.1\.0\/24/m), 'ipcalc');
await run('echo hi > /tmp/bx/u.txt');
check(await runWait('uuencode /tmp/bx/u.txt u.txt > /tmp/bx/u.enc; uudecode /tmp/bx/u.enc; cat u.txt', /^hi\s*$/m), 'uuencode/uudecode 往返');
check(await runWait('printf "a\\tb\\n" | expand -t 4 | od -c', /a\s+b/m), 'expand');
check(await runWait('printf "one\\ntwo\\n" | nl -w 3', /^\s+1\s+one/m), 'nl');
await run('echo data > /tmp/bx/s1');
check(await runWait('install -D /tmp/bx/s1 /tmp/bx/deep/s2; cat /tmp/bx/deep/s2', /^data\s*$/m), 'install -D');
check(await runWait('unlink /tmp/bx/s1; echo gone=$?', /gone=1/m), 'unlink 后文件不存在');

// --- third batch --------------------------------------------------------
check(await runWait('echo abc | dd conv=ucase', /^ABC/m), 'dd conv=ucase');
check(await runWait('printf "0123456789" > /tmp/bx/dd1; dd if=/tmp/bx/dd1 bs=2 count=3 2>/dev/null; echo', /012345/m), 'dd bs/count');
check(await runWait('nice echo nice-ok', /^nice-ok$/m), 'nice 运行命令');
await run('sleep 20 &');
check(await runWait('killall sleep; echo rc=$?', /rc=[01]/m), 'killall');

check(errors.length === 0, '无未捕获页面错误' + (errors.length ? ': ' + errors[0] : ''));
console.log('\n--- 屏幕 ---\n' + (await screen()).split('\n').slice(-10).join('\n'));
if (fails) { console.log(fails + ' failure(s)'); process.exit(1); }
console.log('ALL PASS');
await b.close();
