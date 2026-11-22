import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1000, height: 640 } });
p.on('pageerror', e => console.log('[e]', (e.stack || e.message).split('\n')[0]));
await p.goto('http://127.0.0.1:8099/');
await p.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
await p.waitForTimeout(2200);
for (const c of ['clear', 'hello-w', 'hello-w']) {
  await p.keyboard.type(c, { delay: 2 });
  await p.keyboard.press('Enter');
  await p.waitForTimeout(2500);
}
console.log(JSON.stringify(await p.evaluate(() => {
  const k = window.kernel;
  const tasks = Object.values(k.tasks).map(t => ({
    pid: t.pid, ppid: t.parent && t.parent.pid, state: t.state,
    exe: t.pendingExePath || t.exePath, args: (t.args || []).join(' '),
    hasHeap: !!t.sheap, waitOff: t.waitOff,
  }));
  return { tasks, fg: k.ttyFgPid, ttyPgrp: k.tty.pgrp };
}), null, 1));
await b.close();
