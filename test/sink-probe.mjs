import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 960, height: 560 } });
await p.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
await p.waitForTimeout(2000);
await p.evaluate(() => {
  const orig = window.kernel.tty.opts.onWrite;
  window.__cap = [];
  window.kernel.tty.opts.onWrite = function (d) {
    window.__cap.push(String.fromCharCode.apply(null, d).replace(/\r/g, '<CR>').replace(/\n/g, '<LF>'));
    return orig(d);
  };
});
const type = async (c, ms=1500) => { await p.keyboard.type(c,{delay:8}); await p.keyboard.press('Enter'); await p.waitForTimeout(ms); };
await type('sh', 2500);
await type('echo inside-nested', 2000);
console.log('sink after nested echo:', JSON.stringify((await p.evaluate(() => window.__cap)).slice(-8)));
await b.close();
