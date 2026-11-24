import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 980, height: 600 } });
p.on('pageerror', e => console.log('[pageerror]', e.message.slice(0,200)));
p.on('console', m => { const t=m.text(); if (/\[tty\]|kernel/.test(t)) console.log('[c]', t.slice(0,150)); });
p.on('pageerror', e => console.log('[pageerror]', e.message.slice(0,200)));
await p.addInitScript(() => { window.__TTY_DEBUG = true; window.__STRACE = true; });
await p.goto((process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
const dump = () => p.evaluate(() => ({
  tasks: Object.keys(window.kernel.tasks).map(id => ({ pid:+id, pgid:window.kernel.tasks[id].pgid, st:window.kernel.tasks[id].state,
    fds: Object.keys(window.kernel.tasks[id].files).map(fd => fd+':'+(window.kernel.tasks[id].files[fd] ? window.kernel.tasks[id].files[fd].constructor.name : 'gone')).join(',') })),
  ttyPgrp: window.kernel.tty.pgrp, fg: window.kernel.ttyFgPid, shell: window.kernel.ttyShellPid,
}));
const wait = async (re,t=10000) => { const s=Date.now(); while(Date.now()-s<t){ if(re.test(await screen())) return true; await p.waitForTimeout(120);} return false; };
await wait(/^[#$]\s?$/m, 20000);
const type = async (c, ms=1500) => { await p.keyboard.type(c,{delay:5}); await p.keyboard.press('Enter'); await p.waitForTimeout(ms); };
await type('sh', 2000);
console.log('after sh:', JSON.stringify(await dump()));
await type('exit', 2500);
console.log('after exit:', JSON.stringify(await dump()));
await type('echo after-nested', 1800);
console.log('after echo:', JSON.stringify((await screen()).split('\n').filter(l=>l.trim()).slice(-5)));
console.log('state:', JSON.stringify(await dump()));
await b.close();
