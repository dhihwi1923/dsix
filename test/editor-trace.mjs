import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 900, height: 500 } });
p.on('pageerror', e => console.log('[pageerror]', e.message.slice(0,200)));
p.on('console', m => { if (/\[ed\]/.test(m.text())) console.log('[c]', m.text()); });
await p.addInitScript(() => { window.__ED_DEBUG = true; });
await p.goto('http://127.0.0.1:8099/');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
await p.waitForTimeout(2000);
await p.evaluate(() => {
  const orig = window.kernel.tty.opts.onWrite;
  window.__cap = [];
  window.kernel.tty.opts.onWrite = function (d) {
    window.__cap.push(JSON.stringify(String.fromCharCode.apply(null, d)));
    return orig(d);
  };
});
await p.waitForTimeout(200);
await p.evaluate(() => {
  window.__cap = [];
  window.__in = [];
  const origIn = window.kernel.input.bind(window.kernel);
  window.kernel.input = function (d) { window.__in.push(JSON.stringify(d)); return origIn(d); };
});
await p.keyboard.type('abc', { delay: 120 });
await p.waitForTimeout(600);
console.log('writes:', (await p.evaluate(() => window.__cap)).join(' '));
console.log('inputs:', (await p.evaluate(() => window.__in)).join(' '));
console.log('editor buf:', await p.evaluate(() => window.kernel.editor.getLine()));
await b.close();
