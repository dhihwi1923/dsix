// Rogue 5.4.4: a curses dungeon crawler, packaged.
//
// The interesting bits are that it needs 24x80, keeps a score file in
// /var/games and a saved game wherever the player asks, and that its
// quit path is a three-key dance: Q, y, space.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';
import { installPackage } from './pkg-util.mjs';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 820 } });
const errors = [];
page.on('pageerror', (e) => { if (!isKnownNoise(e.message)) errors.push(e.message); });
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto((process.env.BROWSIX_URL || 'http://127.0.0.1:8099/') + '?user=browsix');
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
	while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(120); }
	return false;
};
const promptCount = async () => (await screen()).split('\n').filter((l) => /^[$#]\s?$/.test(l)).length;
async function settle(t = 60000, before = null) {
	if (before === null) before = await promptCount();
	const s = Date.now();
	while (Date.now() - s < t) { if (await promptCount() > before) return true; await page.waitForTimeout(120); }
	return false;
}
async function run(cmd, t = 60000) {
	await waitShell(15000);
	await page.keyboard.type(cmd, { delay: 2 });
	await page.keyboard.press('Enter');
	await page.waitForTimeout(300);
	return waitShell(t);
}
// When the game exits the alternate screen is restored, which scrolls
// the buffer and makes prompt counting unreliable; ask the kernel instead:
// the only process left should be the shell.
const shellIdle = () => page.evaluate(() => Object.keys(window.kernel.tasks)
	.map(Number).filter((pid) => pid > 2).every((pid) => {
		const t = window.kernel.tasks[pid];
		return !t || t.state !== 1;           // 1 = running
	}));
async function waitShell(t = 20000) {
	const s = Date.now();
	while (Date.now() - s < t) {
		if (await shellIdle()) return true;
		await page.waitForTimeout(150);
	}
	return false;
}

// Rogue's death/quit path prints several screens, each waiting for a
// space ("-more-"), so #spaces is not fixed.  Only the top line is ever
// a fresh prompt, so check there rather than anywhere on the screen.
async function topLine() {
	return page.evaluate(() => {
		const b = window.__term.buffer.active;
		const l = b.getLine(0);
		return l ? l.translateToString(true).replace(/\s+$/, '') : '';
	});
}
async function waitTop(re, t) {
	const s = Date.now();
	while (Date.now() - s < t) { if (re.test(await topLine())) return true; await page.waitForTimeout(100); }
	return false;
}
async function quitGame() {
	for (let attempt = 0; attempt < 6; attempt++) {
		if (await waitShell(800)) return true;      // already back
		await page.keyboard.press(' ');             // clear a pending -more-
		await page.waitForTimeout(200);
		if (await waitShell(800)) return true;
		await page.keyboard.press('Q');
		if (!(await waitTop(/really quit\?/, 3000))) continue;
		await page.keyboard.press('y');
		await page.waitForTimeout(600);
		for (let i = 0; i < 12; i++) {
			if (await waitShell(1200)) return true;
			await page.keyboard.press(' ');
			await page.waitForTimeout(400);
		}
	}
	return waitShell(3000);
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
const fileExists = (p) => page.evaluate((q) => new Promise((r) => window.kernel.fs.stat(q, (e) => r(!e))), p);
const ttyState = () => page.evaluate(() => {
	const t = window.kernel.consoles[0].tty;
	return { icanon: t.icanon, echo: t.echo };
});

await wait(/^[$#]\s?$/m, 30000);
check(!(await fileExists('/usr/bin/rogue')), 'base 里没有 rogue（是软件包）');
await installPackage(page, 'rogue_5.4.4.dpk');
check(/installed rogue 5\.4\.4/.test(await screen()), '包装上了');
check(await fileExists('/usr/local/bin/rogue'), '在 /usr/local/bin');

// ---- start, look at the level ---------------------------------------
await page.keyboard.type('rogue', { delay: 3 });
await page.keyboard.press('Enter');
check(await wait(/Level: 1\s+Gold: 0\s+Hp:/, 20000), '开局：状态行出现');
const start = await screen();
check(/@/.test(start), '玩家 @ 画出来了');
check(/[-|]{5,}/.test(start), '房间和走廊画出来了');
check(/Hp: \d+\(\d+\)/.test(start) && /Str: \d+\(\d+\)/.test(start), '属性行齐全');
check(!(await ttyState()).icanon, 'rogue 把终端设成 raw/cbreak');
await page.screenshot({ path: 'test/rogue-start.png' });

// ---- move around ----------------------------------------------------
const pos = async () => {
	const m = /Level: 1[\s\S]*?Gold: (\d+)/.exec(await screen());
	return m ? m[1] : null;
};
await page.keyboard.press('l');
await page.keyboard.press('j');
await page.keyboard.press('h');
await page.keyboard.press('k');
await page.waitForTimeout(600);
check(/Level: 1/.test(await screen()), '走动之后游戏还在');
check(!(await ttyState()).icanon, '走动不会弄坏终端');

// ---- inventory ------------------------------------------------------
// a key that arrives before rogue's raw mode is running is dropped, so
// retry once rather than failing a whole suite on a scheduling hiccup
let inv = false;
for (let i = 0; i < 3 && !inv; i++) {
	await page.keyboard.press('i');
	inv = await wait(/some food/, 6000);
}
check(inv, '按 i 打开背包');
// the inventory is drawn a line at a time: let it finish before reading it
check(await wait(/ring mail|mace|short bow|dagger/, 6000), '背包里有初始装备');
await page.screenshot({ path: 'test/rogue-inventory.png' });
await page.keyboard.press(' ');
await page.waitForTimeout(500);

// ---- quit: Q asks, y confirms, space dismisses the -more- -----------
await page.keyboard.press('Q');
check(await wait(/really quit\?/, 8000), 'Q 先问 really quit?');
await page.keyboard.press('y');
check(await wait(/-more-|gold/, 8000), 'y 之后报告战绩');
check((await shellIdle()) === false, '还没按空格时游戏没退出');
for (let i = 0; i < 12; i++) {
	if (await waitShell(1500)) break;
	await page.keyboard.press(' ');
	await page.waitForTimeout(600);
}
check(await waitShell(10000), '空格翻过战绩后回到 shell');
check((await ttyState()).icanon, '退出后终端回到 cooked');

// ---- the score file ------------------------------------------------
check(await fileExists('/var/games/rogue.scores'), '成绩写进 /var/games/rogue.scores');
await waitShell(15000);
await page.keyboard.type('rogue -s', { delay: 3 });
await page.keyboard.press('Enter');
check(await wait(/Top  Ten  Rogueists/, 12000), 'rogue -s 打开榜首');
check(/Rank\s+Score\s+Name/.test(await screen()), '排行榜有表头');
await page.screenshot({ path: 'test/rogue-scores.png' });
for (let i = 0; i < 8; i++) {          // the list ends with a -more-
	if (await waitShell(1200)) break;
	await page.keyboard.press(' ');
	await page.waitForTimeout(500);
}
check(await waitShell(8000), '排行榜看完回到 shell');

// ---- save and restore ----------------------------------------------
// the map is a signature of this particular game: a fresh one would differ
// the dungeon walls, wherever curses happened to draw them on screen
const mapSignature = async () => (await screen()).split('\n')
	.filter((l) => /[|+]/.test(l)).join('\n');
await page.keyboard.type('rogue', { delay: 3 });
await page.keyboard.press('Enter');
check(await wait(/Level: 1/, 20000), '再开一局');
const mapBefore = await mapSignature();
await page.keyboard.press('S');
check(await wait(/file name\?/, 8000), 'S 询问存档文件名');
await page.keyboard.press('Enter');       // accept the default rogue.save
await page.waitForTimeout(1500);
check(await fileExists('/home/browsix/rogue.save'), '存档写到 cwd 的 rogue.save');
check(await quitGame(), '存完档能退回 shell');

await waitShell(15000);
await wait(/^[$#]\s?$/m, 10000);
await page.keyboard.type('rogue rogue.save', { delay: 4 });
await page.keyboard.press('Enter');
const restarted = await wait(/Level: \d+/, 25000);
if (!restarted) console.log('  screen:\n' + (await screen()).split('\n').slice(-14).join('\n'));
check(restarted, '带存档名启动能进游戏');
await page.waitForTimeout(600);
check(await mapSignature() === mapBefore, '读档恢复的是同一张地图');
check(await quitGame(), '恢复的存档也能正常退出');

// ---- uninstall ------------------------------------------------------
check(await run('dsixpm remove rogue') && /removed rogue 5\.4\.4/.test(await screen()), '能卸掉');
check(!(await fileExists('/usr/local/bin/rogue')), '卸载后二进制消失');

check(errors.length === 0, '没有页面异常' + (errors.length ? '：' + errors[0] : ''));
console.log(fails ? '\n' + fails + ' FAILED' : '\nOK');
await browser.close();
process.exit(fails ? 1 : 0);
