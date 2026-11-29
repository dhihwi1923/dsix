// Backups: snapshot the writable filesystem into a .zip, get it out of
// the browser, and put it back.
//
// The interesting part is not the format (it is a plain ZIP) but the
// round trip through the host: a backup that cannot leave the browser is
// useless, so this suite downloads it with the preview pane's ⭳ button,
// deletes the state, drags the downloaded file back in, and restores.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isKnownNoise } from './noise.mjs';
import { installPackage, dropFile } from './pkg-util.mjs';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1240, height: 820 }, acceptDownloads: true });
const page = await ctx.newPage();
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
const wait = async (re, t = 30000) => {
	const s = Date.now();
	while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); }
	return false;
};
// Wait for the command to finish: the screen must have changed and the
// last line must be a prompt.  Counting prompts (the old way) breaks as
// soon as the scrollback fills up -- the count can *drop* -- which made
// this suite fail under load even though the command had succeeded.
async function settle(t = 60000, before = null) {
	const s = Date.now();
	while (Date.now() - s < t) {
		const now = await screen();
		const lines = now.split('\n');
		const last = lines[lines.length - 1] || '';
		if ((before === null || now !== before) && /^[$#]\s?$/.test(last)) return true;
		await page.waitForTimeout(120);
	}
	return false;
}
async function run(cmd, t = 120000) {
	const before = await screen();
	await page.keyboard.type(cmd, { delay: 2 });
	await page.keyboard.press('Enter');
	return settle(t, before);
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
const fileExists = (p) => page.evaluate((q) => new Promise((r) => window.kernel.fs.stat(q, (e) => r(!e))), p);
const fileText = (p) => page.evaluate((q) => new Promise((r) =>
	window.kernel.fs.readFile(q, 'utf8', (e, t) => r(e ? null : String(t)))), p);

await wait(/^[$#]\s?$/m, 30000);

// ---- state worth losing -------------------------------------------------
await run('mkdir -p /home/browsix/proj/sub');
await run('echo hello-backup > /home/browsix/note.txt');
await run('printf "int main(){}\\n" > /home/browsix/proj/a.c');
await run('echo deep > /home/browsix/proj/sub/deep.txt');
await installPackage(page, '2048_1.0.3.dpk');
check(/installed 2048/.test(await screen()), '先装一个包（备份要包含已装的包）');

// ---- create -------------------------------------------------------------
check(await run('cd /home/browsix && dsixbackup snap.zip') && /backed up \d+ files/.test(await screen()),
	'dsixbackup 写出一份快照');
check(await fileExists('/home/browsix/snap.zip'), '快照文件在 cwd');
check(await run('dsixbackup list snap.zip') && /release\s+1\./.test(await screen()), 'list 读出 release 字段');
check(/\/home\/browsix\/note\.txt/.test(await screen()), 'list 列出备份里的文件');
const named = await run('cd / && dsixbackup');
// the name is also on disk: prefer that over a screen that may not have
// scrolled into view yet under load
let nameMatch = /dsix-backup-\d{8}-\d{4}\.zip/.exec(await screen());
for (let i = 0; i < 10 && !nameMatch; i++) {
	await page.waitForTimeout(300);
	nameMatch = /dsix-backup-\d{8}-\d{4}\.zip/.exec(await screen());
}
const namedOk = !!nameMatch && await fileExists('/' + nameMatch[0]);
if (!namedOk) console.log('  screen:\n' + (await screen()).split('\n').slice(-6).join('\n'));
check(named && namedOk, '不带参数时用默认文件名 dsix-backup-<时间>.zip');
await run('rm -f /dsix-backup-*.zip');

// ---- wipe ---------------------------------------------------------------
await run('rm -rf /home/browsix/proj /home/browsix/note.txt');
await run('dsixpm remove 2048');
check(!(await fileExists('/home/browsix/note.txt')), '清掉文件');
check(!(await fileExists('/usr/local/bin/2048')), '卸掉包');
check(await run('dsixpm list') && /no packages installed/.test(await screen()), '`dsixpm list` 空了');

// ---- restore ------------------------------------------------------------
check(await run('dsixbackup restore --dry-run /home/browsix/snap.zip') &&
	/would restore \d+ files/.test(await screen()), '--dry-run 只列计划');
check(!(await fileExists('/home/browsix/note.txt')), 'dry run 没写文件');
check(await run('dsixbackup restore /home/browsix/snap.zip') && /restored \d+ files/.test(await screen()),
	'restore 完成');
check(await fileExists('/home/browsix/note.txt'), '文件回来了');
check((await fileText('/home/browsix/note.txt') || '').includes('hello-backup'), '内容一字不差');
check(await fileExists('/home/browsix/proj/sub/deep.txt'), '嵌套目录和深文件也回来了');
check((await fileText('/home/browsix/proj/a.c') || '').includes('int main'), '第二个文件内容正确');
check(await run('dsixpm list') && /2048\s+1\.0\.3/.test(await screen()), '包数据库一起恢复');
check(await fileExists('/usr/local/bin/2048'), '包的文件回来了');
check(await run('dsixpm verify') && /all match/.test(await screen()), '恢复后的包校验通过');
check(await run('which 2048') && /\/usr\/local\/bin\/2048/.test(await screen()), '恢复后立刻能执行');

// ---- refusing garbage ---------------------------------------------------
await run('echo "not a zip" > /home/browsix/bad.zip');
check(await run('dsixbackup restore /home/browsix/bad.zip') && /not a zip/.test(await screen()),
	'拒绝不是 zip 的文件');
check((await fileText('/home/browsix/note.txt') || '').includes('hello-backup'), '拒绝时什么都没改');
check(await run('dsixbackup restore /home/browsix/nosuch.zip') && /cannot read/.test(await screen()),
	'读不到的文件给出错误');

// ---- the whole point: leave the browser and come back -------------------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsix-bak-'));
const saved = path.join(tmp, 'from-host.zip');
// click the snapshot in the tree, then the ⭳ button in the preview pane
await page.evaluate(() => {
	const row = document.querySelector('[data-path="/home/browsix/snap.zip"]');
	if (row) row.click();
});
await page.waitForTimeout(500);
check(/snap\.zip/.test(await page.evaluate(() => document.getElementById('preview-name').textContent)),
	'点文件能预览');
const [download] = await Promise.all([
	page.waitForEvent('download', { timeout: 20000 }),
	page.click('#btn-preview-download'),
]);
await download.saveAs(saved);
const hostBytes = fs.readFileSync(saved);
check(hostBytes.length > 1000 && hostBytes[0] === 0x50 && hostBytes[1] === 0x4b,
	'下载到主机的是一个货真价实的 ZIP（PK 魔数）');

// wipe again, drag the downloaded file back in, restore from it
await run('rm -rf /home/browsix/proj /home/browsix/note.txt');
await run('dsixpm remove 2048');
await run('cd /home/browsix');
const brought = await dropFile(page, saved, 'coming-back.zip');
check(await fileExists(brought), '下载的文件能再拖回来（' + brought + '）');
check(await run('dsixbackup restore ' + brought) && /restored \d+ files/.test(await screen()),
	'从主机带回来的快照也能恢复');
check((await fileText('/home/browsix/note.txt') || '').includes('hello-backup'), '恢复内容正确');
check(await run('dsixpm list') && /2048\s+1\.0\.3/.test(await screen()), '包也回来了');

check(errors.length === 0, '没有页面异常' + (errors.length ? '：' + errors[0] : ''));
console.log(fails ? '\n' + fails + ' FAILED' : '\nOK');
await browser.close();
process.exit(fails ? 1 : 0);
