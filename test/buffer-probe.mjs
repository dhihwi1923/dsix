import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage();
await p.goto('http://127.0.0.1:8099/');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const r = await p.evaluate(() => {
  const B = window.Buffer;
  const ab = new ArrayBuffer(16);
  const buf = new B(ab);
  buf[0] = 65;
  buf[1] = 66;
  const u8 = new Uint8Array(ab);
  let copyRet = null;
  try {
    const src = new B(4); src[0] = 88;
    copyRet = src.copy(buf, 2, 0, 1);
  } catch (e) { copyRet = 'throw: ' + e.message; }
  return {
    buf0: buf[0], buf1: buf[1],
    u8_0: u8[0], u8_1: u8[1], u8_2: u8[2],
    sameBuffer: buf.buffer === ab,
    byteOffset: buf.byteOffset,
    length: buf.length,
    copyRet,
    ctor: buf.constructor && buf.constructor.name,
    isU8: buf instanceof Uint8Array,
  };
});
console.log(JSON.stringify(r, null, 1));
await b.close();
