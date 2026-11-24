import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 680 } });
await page.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  return L.join('\n');
});
async function wait(re,t=20000){const s=Date.now();while(Date.now()-s<t){if(re.test(await screen()))return true;await page.waitForTimeout(120);}return false;}
await wait(/^[#$]\s?$/m, 20000);
for (const c of ['help', 'uname -a', 'cd /usr/bin', 'pwd', 'ls | head -8', 'ps-not-there || echo "exit codes work: $?"', 'head -3 /etc/passwd', 'echo piped | cat | cat']) {
  await page.keyboard.type(c, {delay:5});
  await page.keyboard.press('Enter');
  await wait(/[#$] /m, 5000);
  await page.waitForTimeout(700);
}
await page.screenshot({path:'test/demo.png'});
console.log(await screen());
await browser.close();
