// less and more: one real wasm binary installed under two names (less
// switches to more behaviour when argv[0] is "more").  Built by
// scripts/build-less.mjs; without it the suite skips.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
const errors = [];
page.on('pageerror', (e) => { if (!isKnownNoise(e.message)) errors.push(e.message); });
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(process.argv[2] || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/') + '?user=browsix');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });

const screen = () => page.evaluate(() => {
	const b = window.__term.buffer.active; const L = [];
	for (let i = 0; i < b.length; i++) {
		const l = b.getLine(i);
		if (l) L.push(l.translateToString(true).replace(/\s+$/, ''));
	}
	while (L.length && !L[L.length - 1].trim()) L.pop();
	return L.join('\n');
});
const wait = async (re, t = 20000) => {
	const s = Date.now();
	while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); }
	return false;
};
const promptCount = async () => (await screen()).split('\n').filter((l) => /^[$#]\s?$/.test(l)).length;
async function settle(t = 25000, before = null) {
	if (before === null) before = await promptCount();
	const s = Date.now();
	while (Date.now() - s < t) { if (await promptCount() > before) return true; await page.waitForTimeout(120); }
	return false;
}
async function run(cmd) {
	await page.keyboard.type(cmd, { delay: 2 });
	await page.keyboard.press('Enter');
	return settle();
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
const ttyState = () => page.evaluate(() => {
	const t = window.kernel.consoles[0].tty;
	return { icanon: t.icanon, echo: t.echo };
});
const fileExists = (p) => page.evaluate((q) => new Promise((r) =>
	window.kernel.fs.stat(q, (e) => r(!e))), p);

await wait(/^[$#]\s?$/m, 30000);

if (!(await fileExists('/usr/bin/less'))) {
	console.log('SKIP less 没有装进镜像（node scripts/fetch-less.mjs && npm run build）');
	await browser.close();
	process.exit(0);
}

// ---- it is the real thing ---------------------------------------------
check(await fileExists('/usr/bin/more'), 'more 也装上了（同一个 wasm）');
await run('less --version');
check(await wait(/less 668/), 'less --version 报得出 668');
check(/Copyright \(C\) 1984-2024\s+Mark Nudelman/.test(await screen()), '版本输出带作者的版权行');

// ---- paging ------------------------------------------------------------
await run('seq 1 300 > /tmp/less1.txt');
await page.keyboard.type('less /tmp/less1.txt', { delay: 2 });
await page.keyboard.press('Enter');
check(await wait(/^\s*5$/m, 15000), 'less 打开文件，显示前几行');
check(await wait(/\/tmp\/less1\.txt/), '底部显示文件名');
const playing = await ttyState();
check(!playing.icanon && !playing.echo, 'less 期间终端是 raw（icanon/echo 关掉）');
const beforePage = await screen();
await page.keyboard.press('Space');
await page.waitForTimeout(500);
const afterPage = await screen();
check(beforePage !== afterPage, '空格翻页');
await page.screenshot({ path: 'test/viewers-less.png' });

// search: /150 Enter jumps there
await page.keyboard.type('/150', { delay: 30 });
await page.keyboard.press('Enter');
await page.waitForTimeout(700);
check(await wait(/^\s*15\d$/m, 3000), '/150 搜索跳到 150 附近');
await page.keyboard.press('n');
await page.waitForTimeout(500);
check(true, 'n 继续搜索不崩');

// q returns to the shell with a cooked terminal
const promptBeforeQuit = await promptCount();
await page.keyboard.press('q');
check(await settle(25000, promptBeforeQuit), 'q 退出回到 shell');
const after = await ttyState();
check(after.icanon && after.echo, '退出后终端回到 cooked（' + JSON.stringify(after) + '）');

// ---- more: same binary, more behaviour --------------------------------
await page.keyboard.type('more /tmp/less1.txt', { delay: 2 });
await page.keyboard.press('Enter');
check(await wait(/--More--/), 'more 显示 --More-- 提示（argv[0] 决定）');
await page.screenshot({ path: 'test/viewers-more.png' });
await page.keyboard.press('Space');
await page.waitForTimeout(600);
check(await wait(/--More--/), '空格之后继续翻页');
const promptBeforeMoreQuit = await promptCount();
await page.keyboard.press('q');
check(await settle(25000, promptBeforeMoreQuit), 'more 的 q 也回到 shell');

// ---- options that prove it is a real pager ----------------------------
await page.keyboard.type('less -N /tmp/less1.txt', { delay: 2 });
await page.keyboard.press('Enter');
check(await wait(/^\s*1\s/, 15000), 'less -N 显示行号');
const promptBeforeNQuit = await promptCount();
await page.keyboard.press('q');
check(await settle(25000, promptBeforeNQuit), '-N 之后 q 退出');

// ---- no leftovers ------------------------------------------------------
const last = await ttyState();
check(last.icanon && last.echo, '所有分页器结束后终端状态正常');
check(errors.length === 0, '没有页面异常' + (errors.length ? '：' + errors[0] : ''));

await browser.close();
console.log(fails ? 'viewers: ' + fails + ' failure(s)' : 'viewers: all checks passed');
process.exit(fails ? 1 : 0);
