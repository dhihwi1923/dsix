// dsixpm: the package manager.
//
// Covers the whole path a user takes -- bring a .dpk in from the host,
// install it, run what it installed, uninstall it -- plus the parts a
// package manager is worthless without: version checks, dependencies,
// conflicts, upgrades, and the database surviving a reload.
//
// The games are *not* in the base image any more (scripts/build-dpk.mjs
// takes them out), so the first half of this suite is also the proof
// that the split works: tetris only exists after dsixpm installs it.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { isKnownNoise } from './noise.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const BSD = path.join(root, 'dist/pkg/bsdgames_2.17.dpk');
if (!fs.existsSync(BSD)) {
	console.error('missing ' + BSD + ' -- run npm run build first');
	process.exit(1);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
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
	while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); }
	return false;
};
const promptCount = async () => (await screen()).split('\n').filter((l) => /^[$#]\s?$/.test(l)).length;
async function settle(t = 30000, before = null) {
	if (before === null) before = await promptCount();
	const s = Date.now();
	while (Date.now() - s < t) { if (await promptCount() > before) return true; await page.waitForTimeout(120); }
	return false;
}
async function run(cmd, t = 30000) {
	await page.keyboard.type(cmd, { delay: 2 });
	await page.keyboard.press('Enter');
	return settle(t);
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
const fileExists = (p) => page.evaluate((q) => new Promise((r) => window.kernel.fs.stat(q, (e) => r(!e))), p);

// drop a binary file (from the host) into the running system
async function drop(file, name, target) {
	const b64 = fs.readFileSync(file).toString('base64');
	await page.evaluate(([b, n]) => {
		const bin = atob(b);
		const bytes = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
		const dt = new DataTransfer();
		dt.items.add(new File([bytes], n, { type: 'application/octet-stream' }));
		document.getElementById('term').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
	}, [b64, name]);
	await page.waitForTimeout(600);
	return target;
}

await wait(/^[$#]\s?$/m, 30000);

// ---- the base image no longer carries the games ------------------------
check(!(await fileExists('/usr/bin/tetris')), 'base 镜像里没有 tetris（已经是包）');
check(!(await fileExists('/usr/bin/2048')), 'base 镜像里没有 2048');
check((await run('dsixpm list')) && /no packages installed/.test(await screen()), 'dsixpm list 初始为空');
check((await run('dsixpm install')) && /no package given/.test(await screen()), 'install 无参数报错');

// ---- install bsdgames from a .dpk dragged in from the host -------------
await drop(BSD, 'bsdgames_2.17.dpk');
check(await fileExists('/home/browsix/bsdgames_2.17.dpk'), 'dpk 落到家目录');
await run('dsixpm info bsdgames_2.17.dpk');
let s1 = await screen();
check(/name:\s+bsdgames/.test(s1) && /version:\s+2\.17/.test(s1), 'info 读出包名与版本');
check(/integrity:\s+ok/.test(s1), 'info 校验逐文件 sha256');

const beforeInstall = await promptCount();
await page.keyboard.type('dsixpm install bsdgames_2.17.dpk', { delay: 2 });
await page.keyboard.press('Enter');
const installed = await wait(/installed bsdgames 2\.17/, 120000);
check(installed, 'install 完成并报告文件数');
await settle(60000, beforeInstall);
check(await fileExists('/usr/local/bin/tetris'), 'tetris 装到 /usr/local/bin');
check(/\(1[0-9] files, [\d.]+ MB\)/.test(await screen()), '安装摘要里的文件数与体积');

check((await run('which tetris')) && /\/usr\/local\/bin\/tetris/.test(await screen()), 'which 走 PATH 找到包里的程序');
check(await run('dsixpm list') && /bsdgames\s+2\.17/.test(await screen()), 'list 显示已安装的包');
check(await run('dsixpm files bsdgames') && /\/usr\/local\/bin\/wargames/.test(await screen()), 'files 列出归属文件');
check(await run('dsixpm owner /usr/local/bin/tetris') && /^bsdgames$/m.test(await screen()), 'owner 反查到包名');
check(await run('dsixpm verify') && /all match/.test(await screen()), 'verify 全部匹配');

// ---- the program actually runs -----------------------------------------
await page.keyboard.type('tetris', { delay: 2 });
await page.keyboard.press('Enter');
check(await wait(/Score:/, 15000), '从包里装来的 tetris 能启动');
await page.keyboard.press('q');
await page.waitForTimeout(1200);
await page.keyboard.press('Enter');   // "Hit RETURN to see high scores"
// counting prompts is unreliable right after the alternate screen is
// restored (the save/restore scrolls the buffer), so ask the tty and the
// shell directly: cooked again, and it still runs commands
await page.waitForTimeout(800);
const ttyAfter = await page.evaluate(() => {
	const t = window.kernel.consoles[0].tty;
	return { icanon: t.icanon, echo: t.echo };
});
check(ttyAfter.icanon && ttyAfter.echo, 'tetris 退出后终端回到 cooked');
check(await run('echo back-in-shell') && /back-in-shell/.test(await screen()), 'tetris 之后 shell 仍然可用');

// ---- reinstall / upgrade rules -----------------------------------------
await run('dsixpm install bsdgames_2.17.dpk');
check(/already installed/.test(await screen()), '重复安装被拒绝（提示 --upgrade）');
check(await fileExists('/usr/local/bin/tetris'), '被拒绝的安装没有破坏已装的包');
check(await run('dsixpm install --dry-run --upgrade bsdgames_2.17.dpk') &&
	/would install bsdgames/.test(await screen()), '--dry-run --upgrade 只列出计划');
check(await fileExists('/usr/local/bin/tetris'), 'dry run 没动文件');

// ---- dependency and conflict rules, with packages built in the system --
const PKG_A = JSON.stringify({ name: 'alpha', version: '1.0', summary: 'test fixture A' });
const PKG_B = JSON.stringify({ name: 'beta', version: '2.0', summary: 'needs alpha', depends: { alpha: '>=1.0' } });
const PKG_C = JSON.stringify({ name: 'gamma', version: '0.1', summary: 'conflicts with alpha', conflicts: ['alpha'] });
const PKG_D = JSON.stringify({ name: 'delta', version: '3.0', summary: 'needs beta 3', depends: { beta: '>=3.0' } });
for (const d of ['a', 'b', 'c', 'd'])
	await run('mkdir -p /tmp/pk/' + d + '/bin');
await run("printf '" + PKG_A + "' > /tmp/pk/a/DSIX-PKG.json");
await run("printf '" + PKG_B + "' > /tmp/pk/b/DSIX-PKG.json");
await run("printf '" + PKG_C + "' > /tmp/pk/c/DSIX-PKG.json");
await run("printf '" + PKG_D + "' > /tmp/pk/d/DSIX-PKG.json");
await run("printf '#!/bin/sh\\necho alpha-ran\\n' > /tmp/pk/a/bin/alpha");
await run("printf '#!/bin/sh\\necho beta-ran\\n' > /tmp/pk/b/bin/beta");
await run("printf '#!/bin/sh\\necho gamma-ran\\n' > /tmp/pk/c/bin/gamma");
await run("printf '#!/bin/sh\\necho delta-ran\\n' > /tmp/pk/d/bin/delta");
check(await run('dsixpm build /tmp/pk/a -o /tmp/alpha.dpk') && /built \/tmp\/alpha\.dpk/.test(await screen()), 'build 造出 alpha.dpk');
await run('dsixpm build /tmp/pk/b -o /tmp/beta.dpk');
await run('dsixpm build /tmp/pk/c -o /tmp/gamma.dpk');
await run('dsixpm build /tmp/pk/d -o /tmp/delta.dpk');
check(await run('dsixpm info /tmp/alpha.dpk') && /name:\s+alpha/.test(await screen()), 'build 出的包能被 info 读回');

check(await run('dsixpm install /tmp/beta.dpk') && /needs alpha >=1\.0/.test(await screen()), '缺依赖时安装被拒绝');
await run('dsixpm install /tmp/alpha.dpk');
check(/installed alpha 1\.0/.test(await screen()), 'alpha 装上');
check(await run('alpha') && /alpha-ran/.test(await screen()), '装来的 shell 脚本能执行');
check(await run('dsixpm install /tmp/beta.dpk') && /installed beta 2\.0/.test(await screen()), '依赖满足后 beta 装上');
check(await run('dsixpm install /tmp/delta.dpk') && /needs beta >=3\.0/.test(await screen()), '版本区间不满足也拒绝');
check(await run('dsixpm install /tmp/gamma.dpk') && /conflicts with installed alpha/.test(await screen()), 'conflicts 生效');
check(await run('dsixpm remove alpha') && /beta depends on alpha/.test(await screen()), '被依赖的包不能删');
check(await run('dsixpm remove beta alpha') && /removed beta 2\.0/.test(await screen()), '先删使用者再删被依赖者');
check(!(await fileExists('/usr/local/bin/alpha')), 'remove 删掉了文件');

// ---- persistence -------------------------------------------------------
await page.waitForTimeout(1200);          // let the snapshot debounce fire
await page.reload();
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
await wait(/^[$#]\s?$/m, 40000);
await page.waitForTimeout(2500);
// the restore replays the snapshot file by file, so the database is
// only guaranteed to be there once the shell is: give it a moment and
// retry rather than racing the first prompt
let dbBack = false;
for (let i = 0; i < 12 && !dbBack; i++) {
	await run('dsixpm list');
	dbBack = /bsdgames\s+2\.17/.test(await screen());
	if (!dbBack) await page.waitForTimeout(500);
}
if (!dbBack)
	console.log('  db:', await page.evaluate(() => new Promise((r) =>
		window.kernel.fs.readFile('/var/lib/dsixpm/installed.json', 'utf8', (e, t) => r(e ? String(e) : String(t).slice(0, 200))))));
check(dbBack, '刷新后包数据库还在');
check(await fileExists('/usr/local/bin/tetris'), '刷新后包文件还在');
check(await run('dsixpm verify') && /all match/.test(await screen()), '刷新后文件校验仍通过');

// ---- uninstall ---------------------------------------------------------
check(await run('dsixpm remove bsdgames', 40000) && /removed bsdgames 2\.17/.test(await screen()), 'remove 卸载 bsdgames');
check(!(await fileExists('/usr/local/bin/tetris')), '卸载后 tetris 不在 PATH 里');
check(await run('dsixpm list') && /no packages installed/.test(await screen()), '卸载后 list 为空');
check(await fileExists('/var/lib/dsixpm/installed.json'), '数据库文件仍在（空表）');

// ... and that removal is persisted too: a snapshot taken before an
// uninstall must not come back on reload
await page.waitForTimeout(1500);
await page.reload();
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 40000 });
await wait(/^[$#]\s?$/m, 40000);
await page.waitForTimeout(2000);
check(await run('dsixpm list') && /no packages installed/.test(await screen()),
	'卸载也会持久化（刷新后依然没有包）');
check(!(await fileExists('/usr/local/bin/tetris')), '刷新后也没有残留的包文件');

// ---- a package may ship a symbolic link ---------------------------------
// `dsixpm build` writes type '2' entries, and install creates them with
// symlink(2): the link must survive as a link, run, and verify by target.
await run('mkdir -p /tmp/linksrc/bin');
await run('cp /usr/bin/hello-w /tmp/linksrc/bin/greet');
await run('ln -s greet /tmp/linksrc/bin/hi');
await run(`echo '{"name":"linkdemo","version":"1.0.0","summary":"a link"}' > /tmp/linksrc/DSIX-PKG.json`);
check(await run('cd /tmp/linksrc && dsixpm build .', 30000) && /built demo|built linkdemo/.test(await screen()),
	'dsixpm build 打包一个含软链接的包');
check(await run('dsixpm install /tmp/linksrc/linkdemo_1.0.0.dpk', 40000) &&
	/installed linkdemo 1\.0\.0/.test(await screen()), '安装含软链接的包');
check(await run('ls -l /usr/local/bin/hi') && /lrwxrwxrwx.*hi -> greet/.test(await screen()),
	'包里的软链接装出来还是链接');
check(await run('hi') && /hello, world/.test(await screen()), '通过包里的链接能执行');
check(await run('ls -l /usr/local/bin/greet') && /-rwxr-xr-x/.test(await screen()),
	'包文件的可执行位来自 manifest');
check(await run('dsixpm verify linkdemo') && /all match/.test(await screen()), '链接按目标校验');
check(await run('dsixpm remove linkdemo', 30000) && /removed linkdemo/.test(await screen()),
	'卸掉链接包');

check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors[0] : ''));
console.log(fails ? '\n' + fails + ' FAILED' : '\nOK');
await browser.close();
process.exit(fails ? 1 : 0);
