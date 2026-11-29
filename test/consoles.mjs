// Virtual consoles: opening tabs, independent shells, closing them.
//
// Each tab is a real console in the kernel (own tty, own shell, own job
// control), not a second view of the same terminal -- so `cd` in one must
// not move the other, and the process table must show both shells.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';

const url = process.argv[2] || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/') + '?user=browsix&consoles=1';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });
await page.goto(url);
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
await page.waitForTimeout(2600);

let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };

// console tabs only: the first tab is the serial log, not a console
const tabs = () => page.evaluate(() =>
	Array.from(document.querySelectorAll('#tabs .tab[data-tab^="c"]')).map(b => b.textContent.trim()));

/** Text of one console pane: 0 is #term, extra ones follow in #term-more. */
const paneText = (n) => page.evaluate((idx) => {
	const el = idx === 0
		? document.getElementById('term')
		: document.querySelectorAll('#term-more > .pane')[idx - 1];
	if (!el) return '';
	const rows = el.querySelectorAll('.xterm-rows > div');
	const L = Array.from(rows).map(r => r.textContent.replace(/\s+$/, ''));
	while (L.length && !L[L.length - 1].trim()) L.pop();
	return L.join('\n');
}, n);

async function waitIn(n, re, t = 20000) {
	const s = Date.now();
	while (Date.now() - s < t) {
		if (re.test(await paneText(n))) return true;
		await page.waitForTimeout(120);
	}
	return false;
}

await waitIn(0, /[$#]\s*$/m, 20000);
check((await tabs()).length === 1 && /tty1/.test((await tabs())[0]), '启动时只有一个控制台（tty1）');

// ---- open a second console -------------------------------------------
await page.click('#tab-add');
await page.waitForTimeout(2500);
check((await tabs()).length === 2 && /tty2/.test((await tabs())[1]), '「+」开出一个新标签 tty2');
check(await waitIn(1, /[$#]\s*$/m, 20000), '新控制台自动登录到 shell');
check(/DSIX/.test(await paneText(1)) && /^[$#]$/m.test(await paneText(1)), '新控制台有自己的欢迎信息和提示符');

// ---- the two shells are independent ----------------------------------
await page.keyboard.type('cd /tmp; pwd', { delay: 4 });
await page.keyboard.press('Enter');
check(await waitIn(1, /^\/tmp$/m, 8000), 'tty2 里 cd /tmp');

await page.click('[data-tab="c0"]');
await page.waitForTimeout(600);
// give tty1 a directory of its own, so "unaffected" is a real comparison
await page.keyboard.type('cd /etc; pwd', { delay: 4 });
await page.keyboard.press('Enter');
check(await waitIn(0, /^\/etc$/m, 8000), 'tty1 里 cd /etc');
await page.keyboard.type('pwd', { delay: 4 });
await page.keyboard.press('Enter');
check(await waitIn(0, /^\/etc$/m, 8000), 'tty1 的 cwd 不受 tty2 影响（仍是 /etc）');

await page.keyboard.type('ps', { delay: 3 });
await page.keyboard.press('Enter');
check(await waitIn(0, /\/bin\/sh -i[\s\S]*\/bin\/sh -i/, 8000), 'ps 里能看到两个 shell（同一个内核）');

// ---- /dev/tty1 .. /dev/tty2 exist ------------------------------------
await page.keyboard.type('ls -l /dev/tty2', { delay: 3 });
await page.keyboard.press('Enter');
check(await waitIn(0, /^crw\S*\s+\d+\s+\S+\s+\S+\s+4,\s*2/m, 8000), '/dev/tty2 是字符设备 4,2');

// back to tty2: its cwd is still /tmp
await page.click('[data-tab="c1"]');
await page.waitForTimeout(600);
await page.keyboard.type('pwd', { delay: 4 });
await page.keyboard.press('Enter');
check(await waitIn(1, /^\/tmp$/m, 8000), '切回 tty2，cwd 仍是 /tmp');

// ---- close it ---------------------------------------------------------
const before = await page.evaluate(() => Object.values(window.kernel.tasks)
	.filter(t => t.state !== 3).length);
await page.click('[data-tab="c1"] .close');
await page.waitForTimeout(1500);
check((await tabs()).length === 1, '关闭后只剩 tty1');
check((await page.evaluate(() => document.querySelectorAll('#term-more > .pane').length)) === 0, '关闭的标签页 DOM 也移除了');
const after = await page.evaluate(() => Object.values(window.kernel.tasks)
	.filter(t => t.state !== 3).length);
check(after < before, '关闭标签时它的进程被收回（' + before + ' → ' + after + '）');
check(await page.evaluate(() => window.kernel.consoles.length === 2 &&
	window.kernel.consoles[1].dead === true), '控制台 1 的槽位标记为可复用');

// console 0 still works after all that
await page.keyboard.type('echo alive', { delay: 4 });
await page.keyboard.press('Enter');
check(await waitIn(0, /^alive$/m, 8000), '关闭其它标签后 tty1 仍然可用');

// ---- reopen: the slot is reused, ids stay stable ---------------------
await page.click('#tab-add');
await page.waitForTimeout(2200);
check((await tabs()).length === 2 && /tty2/.test((await tabs())[1]), '再次新建复用了槽位（仍是 tty2）');
check((await page.evaluate(() => window.kernel.consoles.length)) === 2, '没有无限增长的控制台数组');

check(errors.length === 0, '无未捕获页面错误' + (errors.length ? ': ' + errors[0] : ''));
if (fails) { console.log(fails + ' failure(s)'); process.exit(1); }
console.log('ALL PASS');
await browser.close();
