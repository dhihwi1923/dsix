// Tools added in the night batch: ascii base64 touch which tac awk top
// ed vi, plus the fork emulation being off by default.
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
const t0 = Date.now();
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label + '  +' + ((Date.now() - t0) / 1000).toFixed(1) + 's'); if (!ok) fails++; };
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
async function send(cmd) { await p.keyboard.type(cmd, { delay: 3 }); await p.keyboard.press('Enter'); }

await waitPrompt(20000);

// --- filters ------------------------------------------------------------
check(await runWait('ascii | head -2', /Dec Hex Char/m), 'ascii 打印表头');
check(await runWait('echo -n hello | base64', /^aGVsbG8=\s*$/m), 'base64 编码');
check(await runWait('echo aGVsbG8= | base64 -d; echo', /^hello\s*$/m), 'base64 解码');
await run('printf "1\\n2\\n3\\n" > /tmp/n.txt');
check(await runWait('tac /tmp/n.txt', /^3\s*$/m), 'tac 倒序输出');
check(await runWait('touch /tmp/t1; ls /tmp/t1', /^\/tmp\/t1\s*$/m), 'touch 创建文件');
check(await runWait('which ls sh', /^\/usr\/bin\/ls\s*$/m), 'which 找到命令');
check(await runWait('which nosuchcmd; echo rc=$?', /rc=1/m), 'which 找不到时退出码 1');

// --- awk ----------------------------------------------------------------
check(await runWait('awk "{s+=\\$1} END {print s}" /tmp/n.txt', /^6\s*$/m), 'awk 求和');
check(await runWait('awk -F: "{print \\$1}" /etc/passwd', /^root\s*$/m), 'awk -F 指定分隔符');
await run("echo '/2/ { print \"hit\" }' > /tmp/p.awk");
check(await runWait('awk -f /tmp/p.awk /tmp/n.txt', /^hit$/m), 'awk 正则模式');
check(await runWait('awk "BEGIN {for (i=0;i<3;i++) printf \\"%d \\", i; print \\"\\"}"', /^0 1 2\s*$/m), 'awk BEGIN 循环');
check(await runWait('awk "{a[\\$1]=1} END {print length(a)}" /tmp/n.txt', /^3\s*$/m), 'awk 数组');

// --- top ----------------------------------------------------------------
check(await runWait('top -b -n 1 | head -3', /Tasks:.*total/m), 'top 批量模式');

// --- fork (off by default) ---------------------------------------------
check(await runWait('BROWSIX_FORK=1 fork-demo', /parent: children \d+ and \d+/m), 'fork: 父进程拿到两个 pid');
check(/child A: index 0/.test(await screen()), 'fork: 子进程运行了');
check(/parent: one child exited 0\/0/.test(await screen()) && /the other exited 7\/0/.test(await screen()), 'fork: waitpid 拿到退出码');

// --- ed -----------------------------------------------------------------
await run('printf "alpha\\nbeta\\n" > /tmp/ed.txt');
await send('ed -s /tmp/ed.txt');
await p.waitForTimeout(1000);
await send('1,$p');
await p.waitForTimeout(800);
check(await (async () => { const s = Date.now(); while (Date.now() - s < 8000) { if (/^alpha\s*$/m.test(await screen())) return true; await p.waitForTimeout(100); } return false; })(), 'ed 打开并打印文件');
await send('a'); await p.waitForTimeout(300);
await send('gamma'); await p.waitForTimeout(300);
await send('.'); await p.waitForTimeout(300);
await send('w'); await p.waitForTimeout(600);
await send('q'); await p.waitForTimeout(800);
check(await runWait('cat /tmp/ed.txt', /gamma/m), 'ed 追加并写回');

// --- vi -----------------------------------------------------------------
await run('printf "one\\ntwo\\n" > /tmp/vi.txt');
check(await runWait('cat /tmp/vi.txt', /^two\s*$/m), 'vi 测试文件已就绪');
await send('vi /tmp/vi.txt');
await p.waitForTimeout(2000);
await p.keyboard.type('i', { delay: 150 }); await p.waitForTimeout(500);
await p.keyboard.type('X', { delay: 150 }); await p.waitForTimeout(400);
await p.keyboard.press('Escape'); await p.waitForTimeout(400);
await p.keyboard.type(':wq', { delay: 120 }); await p.keyboard.press('Enter');
await p.waitForTimeout(1500);
check(await runWait('cat /tmp/vi.txt', /^Xone\s*$/m), 'vi 插入并保存');
// :q on an unmodified buffer must leave the editor (this used to fail
// because raw-mode input was delivered twice)
await send('vi /tmp/vi.txt');
await p.waitForTimeout(1800);
await p.keyboard.type(':q', { delay: 120 });
await p.keyboard.press('Enter');
await p.waitForTimeout(1200);
check(await runWait('echo after-vi-quit', /^after-vi-quit\s*$/m), 'vi :q 能退出');

// neofetch is not installed at the moment (scripts/build.mjs has it in
// DISABLED_BINS); skip rather than fail on a deliberately absent program
const hasNeofetch = await p.evaluate(() => new Promise((r) =>
	window.kernel.fs.stat('/usr/bin/neofetch', (e) => r(!e))));
if (hasNeofetch) {
	check(await runWait('neofetch', /DSIX [0-9]+\.[0-9]/m), 'neofetch 报告版本');
	check((await screen()).indexOf('Memory:') >= 0, 'neofetch 读到 /proc/meminfo');
} else {
	console.log('SKIP neofetch 未安装（DISABLED_BINS）');
}

check(errors.length === 0, '无未捕获页面错误' + (errors.length ? ': ' + errors[0] : ''));
console.log('\n--- 屏幕 ---\n' + (await screen()).split('\n').slice(-10).join('\n'));
if (fails) { console.log(fails + ' failure(s)'); process.exit(1); }
console.log('ALL PASS');
await b.close();
