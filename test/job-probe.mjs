import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 980, height: 600 } });
p.on('console', m => { const t = m.text(); if (/\[wait4\]|kernel/.test(t)) console.log('[c]', t.slice(0,160)); });
p.on('pageerror', e => console.log('[pageerror]', e.message.slice(0,200)));
p.on('console', m => { const t = m.text(); if (!/TODO|DevTools|a-fcntl/.test(t)) console.log('[c]', t.slice(0,200)); });
await p.addInitScript(() => { window.__WAIT_DEBUG = true; });
await p.goto('http://127.0.0.1:8099/');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });
const screen = () => p.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length-1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re,t=12000) => { const s=Date.now(); while(Date.now()-s<t){ if(re.test(await screen())) return true; await p.waitForTimeout(120);} return false; };
const st = () => p.evaluate(() => Object.keys(window.kernel.tasks).map(id => ({ pid:+id, pgid: window.kernel.tasks[id].pgid, st: window.kernel.tasks[id].state, exe: window.kernel.tasks[id].exePath })));
await wait(/^#\s?$/m, 20000);

console.log('--- sleep 30 & ---');
await p.keyboard.type('sleep 30 &', {delay:4}); await p.keyboard.press('Enter');
await p.waitForTimeout(1500);
console.log('tasks:', JSON.stringify(await st()));
console.log('--- jobs ---');
await p.keyboard.type('jobs', {delay:4}); await p.keyboard.press('Enter');
await p.waitForTimeout(1200);

console.log('--- 前台 sleep 30 然后 Ctrl-Z ---');
await p.keyboard.type('sleep 30', {delay:4}); await p.keyboard.press('Enter');
await p.waitForTimeout(1200);
await p.keyboard.press('Control+z');
await p.waitForTimeout(2000);
console.log('tasks:', JSON.stringify(await st()));
await p.keyboard.type('jobs', {delay:4}); await p.keyboard.press('Enter');
await p.waitForTimeout(1200);
await p.waitForTimeout(1000);
console.log('--- 屏幕 ---');
console.log(await screen());
console.log('--- 内核 ---');
const info = await p.evaluate(() => ({
  tasks: Object.keys(window.kernel.tasks).map(id => ({ pid:+id, pgid:window.kernel.tasks[id].pgid, st:window.kernel.tasks[id].state, parent: window.kernel.tasks[id].parent && window.kernel.tasks[id].parent.pid })),
  ttyPgrp: window.kernel.tty.pgrp, fg: window.kernel.ttyFgPid, shell: window.kernel.ttyShellPid,
  waiter: !!window.kernel.tty.readWaiter, q: window.kernel.tty.queuedBytes,
  waitQueue: window.kernel.tasks[1] ? window.kernel.tasks[1].waitQueue.length : -1,
  children: window.kernel.tasks[1] ? window.kernel.tasks[1].children.map(c => ({ pid: c.pid, st: c.state })) : [],
}));
console.log(JSON.stringify(info, null, 1));
await b.close();
