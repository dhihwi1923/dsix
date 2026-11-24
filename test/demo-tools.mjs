// Screenshot: the extended userland in action.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1080, height: 700 } });
await p.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re,t=12000) => { const s=Date.now(); while(Date.now()-s<t){ if(re.test(await screen())) return true; await p.waitForTimeout(120);} return false; };
await wait(/^[#$]\s?$/m, 20000);
const type = async (s, ms=1100) => { await p.keyboard.type(s, {delay:4}); await p.keyboard.press('Enter'); await p.waitForTimeout(ms); };

await type('clear');
await type('grep -c : /etc/passwd; grep -i browsix /etc/passwd');
await type('printf "banana\\napple\\ncherry\\n" | sort | head -2');
await type('echo "a:b:c" | cut -d: -f2,3');
await type('printf "x\\ny\\nz\\n" | sed -n 2p');
await type('sed s/browsix/BROWSIX/ /etc/hostname');
await type('ls -l /etc');
await type('du -sh /usr/bin 2>/dev/null || du -h /usr/bin');
await type('df');
await type('printf hello | md5sum');
await type('echo "one" > /tmp/f1; echo "two" > /tmp/f2; diff /tmp/f1 /tmp/f2');
await p.screenshot({ path: 'test/demo-tools.png' });
console.log(await screen());
await b.close();
