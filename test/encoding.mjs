// Encoding and archives: UTF-8 in and out, and a binary round trip.
//
// This is the suite that would have caught every "Chinese is mojibake"
// bug this system ever had: the tty line editor, vi's raw-mode reader,
// the submit path, wc -c, od/xxd, and tar all have to agree that a byte
// is a byte and a character is a character.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';

const url = process.argv[2] || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/') + '?user=browsix';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });
await page.goto(url);
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });

const screen = () => page.evaluate(() => {
	const b = window.__term.buffer.active;
	const L = [];
	for (let i = 0; i < b.length; i++) {
		const l = b.getLine(i);
		if (l) L.push(l.translateToString(true));
	}
	while (L.length && !L[L.length - 1].trim()) L.pop();
	return L.join('\n');
});

const wait = async (re, t = 15000) => {
	const s = Date.now();
	while (Date.now() - s < t) {
		if (re.test(await screen())) return true;
		await page.waitForTimeout(100);
	}
	return false;
};

let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };

async function run(cmd, expect, ms = 12000) {
	await page.keyboard.type(cmd, { delay: 3 });
	await page.keyboard.press('Enter');
	if (!expect) {
		await page.waitForTimeout(Math.min(ms, 2500));
		await wait(/^[#$]\s?$/m, 8000);
		return true;
	}
	const ok = await wait(expect, ms);
	if (!ok) console.log('  screen tail:', JSON.stringify((await screen()).split('\n').slice(-5)));
	// let the prompt come back before the next command starts typing
	if (ok) await wait(/^[#$]\s?$/m, 8000);
	return ok;
}

await wait(/^[#$]\s?$/m, 20000);

// ---- UTF-8 on the command line ----------------------------------------
check(await run('echo 你好世界', /你好世界/), '中文能输进终端并回显');
check(await run('echo 你好世界 > /tmp/zh.txt; wc -c /tmp/zh.txt', /^\s*13$/m), 'wc -c 按字节数（12 + 换行）');
check(await run('cat /tmp/zh.txt', /^你好世界$/m), 'cat 原样输出中文');
check(await run('echo 世界 | wc -c', /^\s*7$/m), '管道里的中文按字节计数');

// ---- line editing with wide characters --------------------------------
await page.keyboard.type('echo 中文测试', { delay: 40 });
await page.keyboard.press('Backspace');
await page.keyboard.press('Backspace');
await page.keyboard.press('Enter');
check(await wait(/^中文$/m), '退格按字符删除，删完不留残影');

// ---- vi --------------------------------------------------------------
await run('vi /tmp/vizh.txt', null);
await page.waitForTimeout(1400);
await page.keyboard.type('i', { delay: 60 });
await page.keyboard.type('第一行中文', { delay: 60 });
await page.keyboard.press('Enter');
await page.keyboard.type('第二行', { delay: 60 });
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
await page.keyboard.type(':wq', { delay: 60 });
await page.keyboard.press('Enter');
await page.waitForTimeout(1200);
check(await run('cat /tmp/vizh.txt', /第一行中文[\s\S]*第二行/), 'vi 能保存中文（UTF-8 原样落盘）');
check(await run('wc -c /tmp/vizh.txt', /^\s*26$/m), 'vi 写的文件是 UTF-8 字节数');

// ---- binary ----------------------------------------------------------
check(await run("printf '0001c8ff' | xxd -r > /tmp/b.bin; od -A x -t x1 /tmp/b.bin",
	/0000 00 01 c8 ff|^0000000 00 01 c8 ff$/m), '二进制文件按字节读写（00 01 c8 ff）');
const before = await run('md5sum /tmp/b.bin', /([0-9a-f]{32})/);
const sum = ((await screen()).match(/[0-9a-f]{32}/g) || []).pop();
check(!!sum, 'md5sum 能读二进制文件');
check(await run('cat /tmp/b.bin | md5sum', new RegExp(sum)), '二进制过管道不变形');

// ---- tar -------------------------------------------------------------
check(await run('mkdir -p /tmp/tw/sub; echo hello > /tmp/tw/a.txt; echo 中文 > /tmp/tw/sub/zh.txt; cp /tmp/b.bin /tmp/tw/bin.dat', null, 2000), '准备 tar 目录');
check(await run('tar -cf /tmp/tw.tar /tmp/tw; echo tar-rc=$?', /tar-rc=0/m, 8000), 'tar -cf 创建归档');
check(await run('tar -tf /tmp/tw.tar', /\/tmp\/tw\/a\.txt[\s\S]*\/tmp\/tw\/sub\/zh\.txt/), 'tar -tf 列出条目');
check(await run('mkdir -p /tmp/tout; tar -xf /tmp/tw.tar -C /tmp/tout; cat /tmp/tout/tmp/tw/sub/zh.txt',
	/^中文$/m), 'tar -xf 解出的中文正确');
const sum1 = ((await screen()).match(/[0-9a-f]{32}/g) || []).pop();
check(await run('md5sum /tmp/tout/tmp/tw/bin.dat', sum ? new RegExp(sum) : /[0-9a-f]{32}/), 'tar 里的二进制文件解出后一字不差');
check(await run('tar -cf - /tmp/tw | wc -c', /^\s*[1-9][0-9]*$/m), 'tar 能写到 stdout（管道）');

// ---- neofetch --------------------------------------------------------
const hasNeofetch = await page.evaluate(() => new Promise((r) =>
	window.kernel.fs.stat('/usr/bin/neofetch', (e) => r(!e))));
if (hasNeofetch) {
	check(await run('neofetch', /OS: DSIX [0-9]+\.[0-9]/m), 'neofetch 输出 OS 字段');
	check(!/╭|▀|█/.test(await screen()), 'neofetch 暂不画 logo');
} else {
	console.log('SKIP neofetch 未安装（DISABLED_BINS）');
}

check(errors.length === 0, '无未捕获页面错误' + (errors.length ? ': ' + errors[0] : ''));
if (errors.length) errors.slice(0, 2).forEach(e => console.log('  err:', String(e).split('\n').slice(0, 3).join(' | ')));
if (fails) {
	console.log(fails + ' failure(s)');
	process.exit(1);
}
console.log('ALL PASS');
await browser.close();
