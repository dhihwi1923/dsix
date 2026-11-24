// Interactive regression test for the browser terminal.
//
// Boots the page, waits for the shell prompt, then drives real
// keystrokes and asserts on what the terminal renders.
//
// Usage: node test/interactive.mjs [url]

import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';

const url = process.argv[2] || (process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } });
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });
page.on('console', m => {
  if (m.type() === 'error') errors.push(m.text());
});

await page.goto(url);
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });

async function screen() {
  return page.evaluate(() => {
    const buf = window.__term.buffer.active;
    const lines = [];
    for (let i = 0; i < buf.length; i++) {
      const l = buf.getLine(i);
      if (l) lines.push(l.translateToString(true));
    }
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    return lines.join('\n');
  });
}

async function waitFor(re, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (re.test(await screen())) return true;
    await page.waitForTimeout(120);
  }
  return false;
}

async function run(cmd, expect, timeout) {
  await page.keyboard.type(cmd, { delay: 8 });
  await page.keyboard.press('Enter');
  const ok = await waitFor(expect, timeout);
  console.log((ok ? 'PASS ' : 'FAIL ') + JSON.stringify(cmd) + ' → /' + expect.source + '/');
  if (!ok) console.log(await screen());
  return ok;
}

let failures = 0;
const check = (ok, label) => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label);
  if (!ok) failures++;
};

// 1. the shell comes up and prints a prompt
check(await waitFor(/^[#$]\s?$/m, 20000), 'shell prompt appears');

// 1b. a bare Enter must not end the session (a zero-length read used
// to look like EOF and closed the shell)
const beforeEnter = await page.evaluate(() => Object.keys(window.kernel.tasks).length);
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
check(await page.evaluate(() => Object.keys(window.kernel.tasks).length) === beforeEnter,
      '空回车不会让 shell 退出');
check((await screen()).split('\n').filter((l) => /^[#$]\s?$/.test(l)).length >= beforeEnter,
      '空回车只是重新出提示符');

// ... and the prompts must not pile up on one line when we then type
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
await page.keyboard.type('echo after-empty-lines', { delay: 8 });
await page.waitForTimeout(400);
const scrNow = await screen();
// [ \t]* (not \s*) so the pattern cannot span prompt lines
const piled = /^[#$](?:[ \t]*#){2,}/m.test(scrNow);
if (piled) console.log('  screen:', JSON.stringify(scrNow.split('\n').filter(l => /^[#$]/.test(l))));
check(!piled, '空回车之后提示符不会堆在同一行');
await page.keyboard.press('Control+u');
await page.waitForTimeout(300);

// 2. plain command
failures += (await run('echo hello', /^hello$/m)) ? 0 : 1;

// 3. pipes + multi-process
// the count depends on how many utilities were built; assert it is a
// plausible number rather than a magic constant
failures += (await run('ls /usr/bin | wc -l', /^\s*([4-9]\d|\d{3,})\s*$/m)) ? 0 : 1;

// 4. filesystem read
failures += (await run('cat /etc/hostname', /^browsix$/m)) ? 0 : 1;

// 5. echo of typed input (line discipline)
check(/cat \/etc\/hostname/.test(await screen()), 'typed line is echoed');

// 6. backspace editing: type "echo abX", erase the X, run
await page.keyboard.type('echo abX', { delay: 8 });
await page.keyboard.press('Backspace');
await page.keyboard.type('c', { delay: 8 });
await page.keyboard.press('Enter');
check(await waitFor(/^abc$/m, 8000), 'backspace edits the line');

// 7. Ctrl-C interrupts a foreground job
await page.keyboard.type('cat /usr/bin/node', { delay: 8 });
await page.keyboard.press('Enter');
await page.waitForTimeout(600);
await page.keyboard.press('Control+c');
await page.waitForTimeout(1200);
check(await waitFor(/^[#$]\s?$/m, 8000), 'Ctrl-C returns to the prompt');

// 8. the shell survives all of that
failures += (await run('echo still-here', /^still-here$/m)) ? 0 : 1;

// 9. working directory state persists across commands
await page.keyboard.type('cd /etc', { delay: 8 });
await page.keyboard.press('Enter');
await page.waitForTimeout(700);
failures += (await run('pwd', /^\/etc$/m)) ? 0 : 1;

await page.screenshot({ path: 'test/interactive.png' });

console.log(failures === 0 && errors.length === 0
  ? '\nALL PASS'
  : `\n${failures} failure(s), ${errors.length} page error(s)`);
if (errors.length) console.log(errors.slice(0, 5).join('\n'));

await browser.close();
process.exit(failures === 0 && errors.length === 0 ? 0 : 1);
