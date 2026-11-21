import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage();
await p.goto('http://127.0.0.1:8099/');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
await p.waitForTimeout(2000);
await p.evaluate(() => {
  const orig = window.kernel.tty.opts.onWrite;
  window.__cap = [];
  window.kernel.tty.opts.onWrite = function (d) {
    window.__cap.push({ len: d.length, text: String.fromCharCode.apply(null, d) });
    return orig(d);
  };
});
await p.keyboard.type('cat /proc/tty/size', {delay:3});
await p.keyboard.press('Enter');
await p.waitForTimeout(2500);
console.log('captured:', JSON.stringify(await p.evaluate(() => window.__cap)));
await b.close();
