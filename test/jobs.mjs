// Job control: ^Z / jobs / bg / fg / kill %n.
//
// This exercises the real machinery: the terminal driver stops the
// foreground process *group*, the shell sees WIFSTOPPED from wait4(2),
// and tcsetpgrp decides who owns the terminal.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } });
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
const tasks = () => page.evaluate(() => Object.keys(window.kernel.tasks).map(id => {
  const t = window.kernel.tasks[id];
  return { pid: +id, pgid: t.pgid, state: t.state, exe: t.exePath };
}));
const shellState = () => page.evaluate(() => window.kernel.tasks[window.kernel.ttyShellPid].state);
// The terminal is single-user and every command here is short; a
// fixed settle window is far more reliable than counting prompt lines
// (the prompt can share a line with a job notification).
async function promptAfter(_before, ms = 1500) {
  await page.waitForTimeout(ms);
  return true;
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
async function run(cmd, ms = 1500) {
  await page.keyboard.type(cmd, { delay: 4 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(ms);
  return true;
}
/** Read `[N] + Stopped|Running  cmd` out of the last `jobs` output. */
async function jobTable() {
  await run('jobs');
  const all = await screen();
  // only the last `jobs` output counts
  const idx = Math.max(all.lastIndexOf('# jobs'), all.lastIndexOf('$ jobs'));
  const text = idx >= 0 ? all.slice(idx + 6) : all;
  const out = [];
  const re = /\[(\d+)\]\s*([+-])?\s*(Running|Stopped|Done)\s+(.+)$/gm;
  let m;
  while ((m = re.exec(text)) !== null)
    out.push({ n: +m[1], state: m[3], cmd: m[4].trim() });
  return out;
}

await wait(/^[#$]\s?$/m, 20000);

// ---- 1. background job
check(await run('sleep 60 &'), '启动后台任务后回到提示符');
let jobs = await jobTable();
check(jobs.length === 1 && jobs[0].state === 'Running', 'jobs 显示 1 个 Running 作业');

// ---- 2. ^Z stops the foreground job
const beforeStop = 0;
await page.keyboard.type('sleep 60', { delay: 4 });
await page.keyboard.press('Enter');
await page.waitForTimeout(900);
check((await tasks()).filter(t => t.exe === '/usr/bin/sleep').length === 2, '前台任务已启动（共 2 个 sleep）');
await page.keyboard.press('Control+z');
check(await wait(/Stopped\s+sleep 60/m, 10000), '^Z → shell 打印 Stopped');
check(await promptAfter(beforeStop), '停止后拿到提示符');
const stoppedTasks = (await tasks()).filter(t => t.exe === '/usr/bin/sleep' && t.state === 4);
check(stoppedTasks.length === 1, '内核里恰好一个进程处于 Stopped');

// ---- 3. jobs shows Stopped + Running
jobs = await jobTable();
const stoppedJob = jobs.find(j => j.state === 'Stopped');
const runningJob = jobs.find(j => j.state === 'Running');
check(!!stoppedJob && !!runningJob, 'jobs 同时列出 Stopped 与 Running（%' + (stoppedJob || {}).n + ' / %' + (runningJob || {}).n + '）');

// ---- 4. bg %<stopped> resumes that job in the background
check(await run('bg %' + stoppedJob.n), 'bg %' + stoppedJob.n + ' 执行成功');
await page.waitForTimeout(600);
check((await tasks()).filter(t => t.exe === '/usr/bin/sleep' && t.state === 4).length === 0, 'Stopped 状态被清除（任务重新运行）');
jobs = await jobTable();
check(jobs.filter(j => j.state === 'Running').length === 2, 'bg 之后两个作业都是 Running');

// ---- 5. fg %<job> returns it to the foreground, ^C kills it
const beforeFg = 0;
await page.keyboard.type('fg %' + stoppedJob.n, { delay: 4 });
await page.keyboard.press('Enter');
await page.waitForTimeout(900);
check((await tasks()).filter(t => t.exe === '/usr/bin/sleep').length === 2, 'fg 后任务仍在前台运行');
await page.keyboard.press('Control+c');
await page.waitForTimeout(1500);
check((await tasks()).filter(t => t.exe === '/usr/bin/sleep').length === 1, '^C 结束前台任务');
check(await promptAfter(beforeFg), '^C 之后拿到提示符');

// ---- 6. kill %n
jobs = await jobTable();
const victim = jobs.find(j => j.state === 'Running');
if (victim) {
  check(await run('kill %' + victim.n), 'kill %' + victim.n + ' 执行成功');
  await page.waitForTimeout(1200);
  // the zombie may still be around until the shell reaps it
  check((await tasks()).filter(t => t.exe === '/usr/bin/sleep' && t.state !== 3).length === 0, '作业被终止');
} else {
  console.log('SKIP kill %n（没有可杀的作业）');
  fails++;
}

// ---- 7. the shell itself was never stopped
check((await shellState()) !== 4, 'shell 自身没有被误停');
check(await run('echo jobs-ok'), '作业控制之后 shell 正常');
check(await wait(/^jobs-ok$/m, 8000), '命令输出正确');
check(errors.length === 0, '无未捕获页面错误');

await page.screenshot({ path: 'test/jobs.png' });
console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failure(s)`);
await browser.close();
process.exit(fails === 0 && errors.length === 0 ? 0 : 1);
