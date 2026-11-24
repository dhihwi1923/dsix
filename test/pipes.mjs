// Pipe integrity: a file must survive a pipeline byte-for-byte.
//
// The browsix@0.9.2 `cat` loses data at 64 KiB boundaries and the
// upstream pipe only tracked a single blocked writer, so this
// regression test asserts on exact byte counts, not just "some
// output appeared".

import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';

const url = process.argv[2] || (process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 620 } });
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

// translateToString(true) strips trailing spaces, so the prompt is
// the line "#" on its own
async function prompt() {
  return waitFor(/^[#$]\s?$/m, 20000);
}

// discover the ground truth from the filesystem itself
await prompt();
await page.keyboard.type('wc -c /usr/bin/node', { delay: 5 });
await page.keyboard.press('Enter');
await prompt();
const m = (await screen()).match(/\n\s*(\d{4,})\s*\n[#$]/);
if (!m) {
  console.log('FAIL could not read the file size');
  console.log(await screen());
  await browser.close();
  process.exit(1);
}
const size = m[1];

let failures = 0;
async function checkCmd(cmd, expectation, label) {
  await page.keyboard.type(cmd, { delay: 4 });
  await page.keyboard.press('Enter');
  const ok = await waitFor(expectation, 25000);
  console.log((ok ? 'PASS ' : 'FAIL ') + label + '  (' + cmd + ')');
  if (!ok) {
    console.log(await screen());
    failures++;
  }
  await prompt();
}

await checkCmd('cat /usr/bin/node | wc -c', new RegExp('\\n\\s*' + size + '\\s*\\n[#$]'), 'one-hop pipe preserves ' + size + ' bytes');
await checkCmd('cat /usr/bin/node | cat | wc -c', new RegExp('\\n\\s*' + size + '\\s*\\n[#$]'), 'two-hop pipe preserves ' + size + ' bytes');
await checkCmd('wc -c < /usr/bin/node', new RegExp('\\n\\s*' + size + '\\s*\\n[#$]'), 'input redirection preserves bytes');

console.log(failures === 0 && errors.length === 0 ? '\nALL PASS' : `\n${failures} failure(s), ${errors.length} page error(s)`);
if (errors.length) console.log(errors.slice(0, 3).join('\n'));
await browser.close();
process.exit(failures === 0 && errors.length === 0 ? 0 : 1);
