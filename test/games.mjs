// The arcade three: TINT (Tetris), 2048 and cmatrix.  All three are real
// wasm binaries (scripts/build-games.mjs) driving the same tty as nano:
// raw mode, a timer, keys, and a clean return to the shell.  Without
// them the suite is a no-op.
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
async function settle(t = 25000) {
	const before = await promptCount();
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
	return { icanon: t.icanon, echo: t.echo, isig: t.isig };
});
const fileExists = (p) => page.evaluate((q) => new Promise((r) =>
	window.kernel.fs.stat(q, (e) => r(!e))), p);

await wait(/^[$#]\s?$/m, 30000);

// the image has to have the score directory before tint ever writes
check(await fileExists('/var/games'), '/var/games 存在（tint 要往里写最高分）');

if (!(await wait(/tint/, 500))) {
	await run('tint -h');
	if (!(await wait(/USAGE: tint/, 15000))) {
		console.log('FAIL 没有 tint（先 node scripts/fetch-games.mjs && npm run build）');
		await browser.close();
		process.exit(1);
	}
}

// ---- tint ------------------------------------------------------------
await run('tint -h');
check(await wait(/USAGE: tint/, 10000), 'tint -h 打出用法');
check(/TINT Is Not Tetris|tint/.test(await screen()), 'tint 是那个老式 Tetris 克隆');

await page.keyboard.type('tint', { delay: 2 });
await page.keyboard.press('Enter');
check(await wait(/Choose a level/, 15000), 'tint 先问起始关卡（原始程序就是这样）');
await page.keyboard.type('1', { delay: 5 });
await page.keyboard.press('Enter');
check(await wait(/H E L P/, 15000), 'tint 画出棋盘和帮助栏（curses 渲染）');
check(await wait(/Your level: 1/), '状态栏显示关卡');
check(await wait(/Next:/), '显示下一块');
const playing = await ttyState();
check(!playing.icanon && !playing.echo, '游戏期间终端是 raw（icanon/echo 关掉）');
await page.screenshot({ path: 'test/games-tint.png' });

await page.keyboard.press('q');
check(await settle(), 'q 退出回到 shell');
const after1 = await ttyState();
check(after1.icanon && after1.echo, '退出后终端回到 cooked（' + JSON.stringify(after1) + '）');

// ---- 2048 ------------------------------------------------------------
await run('2048 --version');
check(await wait(/2048\.c version 1\.0\.3/), '2048 --version 报得出 1.0.3');

await page.keyboard.type('2048', { delay: 2 });
await page.keyboard.press('Enter');
check(await wait(/2048\.c/, 15000), '2048 画出棋盘');
check(await wait(/pts/), '显示分数');
const b2048 = await ttyState();
check(!b2048.icanon, '2048 也把终端设成 raw');
await page.screenshot({ path: 'test/games-2048.png' });
await page.keyboard.press('a');
await page.waitForTimeout(500);
await page.keyboard.press('q');
check(await wait(/QUIT\? \(y\/n\)/, 5000), 'q 之后问 QUIT? (y/n)');
await page.waitForTimeout(400);      // let the prompt's repaint finish
await page.keyboard.press('y');
check(await settle(), 'y 退出回到 shell');
check((await ttyState()).icanon, '2048 退出后 icanon 回来了');

// ---- cmatrix ---------------------------------------------------------
await page.keyboard.type('cmatrix', { delay: 2 });
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);
const rain = (await screen()).split('\n').filter((l) => l.trim().length > 20);
check(rain.length >= 3, 'cmatrix 在下矩阵雨（' + rain.length + ' 行有内容）');
const cm = await ttyState();
check(!cm.icanon && !cm.echo, 'cmatrix 期间终端是 raw');
await page.screenshot({ path: 'test/games-cmatrix.png' });
await page.keyboard.press('q');
check(await settle(), 'cmatrix q 退出');
const after3 = await ttyState();
check(after3.icanon && after3.echo, 'cmatrix 退出后终端恢复正常');

// ---- Ctrl-C still interrupts a game ----------------------------------
await page.keyboard.type('cmatrix', { delay: 2 });
await page.keyboard.press('Enter');
await page.waitForTimeout(1500);
await page.keyboard.press('Control+c');
check(await settle(), '^C 能打断正在跑的游戏');
check((await ttyState()).icanon, '^C 之后终端回到 cooked');

// ---- the Chinese input box must hand the keyboard back ----------------
// The bar exists because a system IME cannot always reach xterm's hidden
// textarea.  If the focus stayed in that box, a running full-screen
// program looked keyboard-dead: every keystroke landed in the box.
const boardMinX = () => page.evaluate(() => {
	const b = window.__term.buffer.active;
	let min = 999;
	for (let y = 0; y < b.length; y++) {
		const l = b.getLine(y); if (!l) continue;
		for (let x = 40; x < 80; x++) {
			const c = l.getCell(x); if (!c) continue;
			const bg = c.getBgColor();
			if (bg > 0 && bg < 8) min = Math.min(min, x);
		}
	}
	return min;
});

await page.click('#btn-ime');
await page.waitForTimeout(300);
check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'ime-input'),
	'打开中文输入框后焦点在输入框上');
await page.fill('#ime-input', 'tint');
await page.click('#ime-send');
check(await wait(/Choose a level/, 15000), '从输入框发送的命令真的进了终端');
await page.fill('#ime-input', '1');
await page.click('#ime-send');
check(await wait(/H E L P/, 15000), '从输入框回答关卡，游戏收到了');
const minXBefore = await boardMinX();
await page.keyboard.press('j');
await page.waitForTimeout(400);
await page.keyboard.press('j');
await page.waitForTimeout(1200);
const minXAfter = await boardMinX();
check(minXAfter < minXBefore, '发送后焦点回到终端，键盘能控制 tint（' +
	minXBefore + ' → ' + minXAfter + '）');
await page.keyboard.press('q');
await settle();
await page.click('#btn-ime');

// ---- no leftovers ----------------------------------------------------
const last = await ttyState();
check(last.icanon && last.echo, '所有游戏结束后终端状态正常 (' + JSON.stringify(last) + ')');
check(errors.length === 0, '没有页面异常' + (errors.length ? '：' + errors[0] : ''));

await browser.close();
console.log(fails ? 'games: ' + fails + ' failure(s)' : 'games: all checks passed');
process.exit(fails ? 1 : 0);
