// bsd-games: the subset that needs no data files and no fork(2).
// scripts/build-bsdgames.mjs compiles them; without it this is a no-op.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';
import { installPackage } from './pkg-util.mjs';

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

// bsd-games ships as a package; install it like a user would.
if (!(await fileExists('/usr/local/bin/rain')))
	await installPackage(page, 'bsdgames_2.17.dpk');

// ---- the ones that just print ----------------------------------------
await run('primes 100 130');
check(await wait(/^101$/m), 'primes 100 130 打出 101');
check(/^127$/m.test(await screen()) && !/^128$/m.test(await screen()), '范围正确（有 127，没有 128）');

await run('echo hello world | caesar 3');
check(await wait(/khoor zruog/), 'caesar 3 是经典的 ROT3');

await run('echo abc | pig');
check(await wait(/abcway/), 'pig 的猪拉丁文');

await run('echo SOS | morse');
check(await wait(/dit dit dit/), 'morse 把 SOS 变成 dit/daw');

await run('pom');
check(await wait(/Moon is/), 'pom 报月相');

await run('number -n 3');
check(await wait(/^\d+$/m), 'number 打印随机数');

await run('echo 42 | wargames');
check(await wait(/Would you like to play a game/), 'wargames 是那个 shell 脚本，能跑');

await run('echo "hi" | ppt | head -2');
check(await wait(/^\|/m), 'ppt 打得出纸带');

// ---- curses: rain is animation only, no keys needed -------------------
await page.keyboard.type('rain', { delay: 2 });
await page.keyboard.press('Enter');
await page.waitForTimeout(1200);
const rain1 = await screen();
await page.waitForTimeout(900);
const rain2 = await screen();
check(rain1 !== rain2, 'rain 在下雨（画面在变）');
check(!(await ttyState()).icanon, 'rain 期间终端是 raw');
await page.screenshot({ path: 'test/bsdgames-rain.png' });
const promptBeforeRain = await promptCount();
await page.keyboard.press('Control+c');
check(await settle(25000, promptBeforeRain), '^C 停掉 rain');
check((await ttyState()).icanon, 'rain 之后终端回到 cooked');

// ---- worms ------------------------------------------------------------
await page.keyboard.type('worms', { delay: 2 });
await page.keyboard.press('Enter');
await page.waitForTimeout(1800);
check(await wait(/O/, 15000), 'worms 画得出虫子');
const promptBeforeWorms = await promptCount();
await page.keyboard.press('Control+c');
check(await settle(25000, promptBeforeWorms), '^C 退出 worms');

// ---- snake ------------------------------------------------------------
await page.keyboard.type('snake', { delay: 2 });
await page.keyboard.press('Enter');
// the arena is drawn with "|" walls; the snake head is an "S" (the body
// is lowercase "s", so this only matches once the game is on screen)
check(await wait(/^\|/m, 20000) && /S/.test(await screen()), 'snake 画出蛇和场地');
await page.screenshot({ path: 'test/bsdgames-snake.png' });
const promptBeforeSnake = await promptCount();
await page.keyboard.press('x');            // snake quits with x
check(await settle(25000, promptBeforeSnake), 'x 退出 snake');
check((await ttyState()).icanon, 'snake 之后终端回到 cooked');

// ---- gomoku -----------------------------------------------------------
await page.keyboard.type('gomoku', { delay: 2 });
await page.keyboard.press('Enter');
check(await wait(/black or white\?/, 15000), 'gomoku 问执黑执白');
await page.keyboard.type('black', { delay: 20 });
await page.keyboard.press('Enter');
check(await wait(/move\?/, 10000), '选黑之后轮到走子');
await page.screenshot({ path: 'test/bsdgames-gomoku.png' });
await page.keyboard.type('h8', { delay: 30 });
await page.keyboard.press('Enter');
check(await wait(/\*\s*\.|\.\s*\*/, 10000), 'h8 落子，棋盘变了');
const promptBeforeGomoku = await promptCount();
await page.keyboard.press('Control+c');
check(await settle(25000, promptBeforeGomoku), '^C 退出 gomoku');

// ---- tetris -----------------------------------------------------------
// The board is drawn with background colours, so the score is the
// observable (a drop scores points), not the screen text.
const tetrisScore = async () => {
	const m = /Score:\s*(\d+)/.exec(await screen());
	return m ? +m[1] : null;
};
await page.keyboard.type('tetris -l 1', { delay: 2 });
await page.keyboard.press('Enter');
check(await wait(/Score:/, 15000), 'tetris 画出记分栏');
const tt0 = await tetrisScore();
await page.keyboard.press('Space');           // drop
await page.waitForTimeout(1200);
const tt1 = await tetrisScore();
check(tt0 !== null && tt1 !== null && tt1 > tt0,
	'空格直落加分（' + tt0 + ' → ' + tt1 + '）');
await page.screenshot({ path: 'test/bsdgames-tetris.png' });
const promptBeforeTetris = await promptCount();
await page.keyboard.press('q');               // quit -> writes the score file
await page.waitForTimeout(1500);
await page.keyboard.press('Enter');           // "Hit RETURN to see high scores"
check(await settle(25000, promptBeforeTetris), 'q 之后退出回到 shell');
check((await ttyState()).icanon, 'tetris 退出后终端回到 cooked');
check(await fileExists('/var/games/tetris.scores'), '高分表写进了 /var/games/tetris.scores');

// ---- no leftovers -----------------------------------------------------
const last = await ttyState();
check(last.icanon && last.echo, '所有 bsd-games 结束后终端状态正常 (' + JSON.stringify(last) + ')');
check(errors.length === 0, '没有页面异常' + (errors.length ? '：' + errors[0] : ''));

await browser.close();
console.log(fails ? 'bsdgames: ' + fails + ' failure(s)' : 'bsdgames: all checks passed');
process.exit(fails ? 1 : 0);
