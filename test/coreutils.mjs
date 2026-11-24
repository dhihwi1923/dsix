// coreutils behaviour: head limits, error wording, and the fact that
// a broken pipe ends a writer instead of hanging the shell.

import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';

const url = process.argv[2] || (process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });

await page.goto(url);
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });

async function screen() {
  return page.evaluate(() => {
    const b = window.__term.buffer.active;
    const L = [];
    for (let i = 0; i < b.length; i++) {
      const l = b.getLine(i);
      if (l) L.push(l.translateToString(true));
    }
    return L.join('\n');
  });
}

async function waitFor(re, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (re.test(await screen())) return true;
    await page.waitForTimeout(150);
  }
  return false;
}

let failures = 0;
async function check(label, cmd, verify) {
  await page.keyboard.type(cmd, { delay: 4 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const ok = await verify();
  console.log((ok ? 'PASS ' : 'FAIL ') + label);
  if (!ok) {
    console.log(await screen());
    failures++;
  }
  await waitFor(/^[#$]\s?$/m, 15000);
}

await waitFor(/^[#$]\s?$/m, 20000);

// head: -n N and the -N shorthand both stop at the limit
await check('head -n 2 /etc/passwd prints exactly two lines',
  'head -n 2 /etc/passwd',
  async () => {
    const s = await screen();
    return /root:x:0:0/.test(s) && /browsix:x:1000/.test(s) &&
      !/^[#$] head -n 2[\s\S]*root:x[\s\S]*browsix:x[\s\S]*root:x/m.test(s);
  });

await check('head -1 works without -n',
  'head -1 /etc/passwd',
  async () => /root:x:0:0/.test(await screen()));

// ^C-able: yes writes forever, head must stop it via EPIPE
await check('yes | head -3 terminates with three lines',
  'yes | head -3',
  async () => {
    const ok = await waitFor(/^[#$]\s?$/m, 15000);
    const s = await screen();
    const ys = (s.match(/^y$/gm) || []).length;
    return ok && ys === 3;
  });

// error text must be a real message, not "undefined"
await check('missing file reports a strerror message',
  'cat /nope',
  async () => {
    const s = await screen();
    return /No such file or directory/.test(s) && !/undefined/.test(s);
  });

// and the shell keeps working afterwards
await check('shell survives an error',
  'echo alive',
  async () => /^alive$/m.test(await screen()));

await page.screenshot({ path: 'test/coreutils.png' });
console.log(failures === 0 && errors.length === 0 ? '\nALL PASS' : `\n${failures} failure(s), ${errors.length} page error(s)`);
if (errors.length) console.log(errors.slice(0, 3).join('\n'));
await browser.close();
process.exit(failures === 0 && errors.length === 0 ? 0 : 1);
