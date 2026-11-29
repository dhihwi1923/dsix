// sysbench (cpu test): it ships as a package, runs the real sysbench loop,
// and prints a sysbench-shaped report.
//
// The number it prints is the point, so this suite also checks that the
// report is internally consistent: events / total time must equal the
// reported "events per second", and increasing --cpu-max-prime has to cut
// the score roughly with the extra work.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';
import { installPackage } from './pkg-util.mjs';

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
async function settle(t = 120000, before = null) {
	if (before === null) before = await promptCount();
	const s = Date.now();
	while (Date.now() - s < t) { if (await promptCount() > before) return true; await page.waitForTimeout(120); }
	return false;
}
async function run(cmd, t = 120000) {
	await page.keyboard.type(cmd, { delay: 2 });
	await page.keyboard.press('Enter');
	return settle(t);
}
let fails = 0;
const check = (ok, label) => { console.log((ok ? 'PASS ' : 'FAIL ') + label); if (!ok) fails++; };
const fileExists = (p) => page.evaluate((q) => new Promise((r) => window.kernel.fs.stat(q, (e) => r(!e))), p);

await wait(/^[$#]\s?$/m, 30000);

check(!(await fileExists('/usr/bin/sysbench')), 'base 里没有 sysbench（是个包）');
await installPackage(page, 'sysbench_1.0.20.dpk');
check(/installed sysbench 1\.0\.20/.test(await screen()), 'sysbench 包装上了');
check(await fileExists('/usr/local/bin/sysbench'), '装到 /usr/local/bin');

check(await run('sysbench --version') && /sysbench 1\.0\.20/.test(await screen()), '--version 报 1.0.20');

// ---- a short run: the report has to be shaped like sysbench's ----------
check(await run('sysbench --cpu-max-prime=2000 --time=1 cpu run') && /CPU speed:/.test(await screen()),
	'cpu run 打印 CPU speed');
const out = await screen();
check(/events per second:\s*[\d.]+/.test(out), '有 events per second');
check(/General statistics:/.test(out) && /total time:/.test(out), '有 General statistics / total time');
check(/Latency \(ms\):/.test(out) && /95th percentile:/.test(out), '有延迟分布（95th percentile）');
check(/Threads fairness:/.test(out), '有 Threads fairness');
check(/Number of threads: 1/.test(out), '报告线程数');

// events / total time == events per second (the report is consistent)
const m = /events per second:\s*([\d.]+)[\s\S]*?total time:\s*([\d.]+)s[\s\S]*?total number of events:\s*(\d+)/.exec(out);
if (!m) {
	check(false, '能解析出 events/sec、total time、total events');
} else {
	const eps = +m[1], total = +m[2], ev = +m[3];
	const calc = ev / total;
	check(Math.abs(eps - calc) / eps < 0.01,
		'events/sec 与 events÷time 一致（' + eps + ' vs ' + calc.toFixed(2) + '）');
	check(eps > 1 && eps < 1e7, 'events/sec 在合理范围（' + eps + '）');
}

// ---- the score has to track the work --------------------------------
// primes below N cost ~N^1.5: 4x the limit should be a third of the score
// or less (allow a wide band; this is a smoke check, not a calibration)
const score = async (prime) => {
	await run('sysbench --cpu-max-prime=' + prime + ' --time=1 cpu run');
	const all = [...(await screen()).matchAll(/events per second:\s*([\d.]+)/g)];
	return all.length ? +all[all.length - 1][1] : 0;
};
const small = await score(1000);
const big = await score(4000);
check(small > big && big > 0, '上限变大分数变小（' + small.toFixed(0) + ' → ' + big.toFixed(0) + '）');
check(small / big > 2, '4 倍上限至少慢 2 倍（实际 ' + (small / big).toFixed(1) + 'x）');

// ---- options behave ------------------------------------------------
check(await run('sysbench --cpu-max-prime=1000 --events=10 cpu run') &&
	/total number of events:\s*10/.test(await screen()), '--events 精确跑到 10 个事件');
check(await run('sysbench --cpu-max-prime=1000 --threads=4 cpu run') &&
	/--threads=4 is not available/.test(await screen()), '多线程被明确拒绝（wasm 没有 pthreads）');
check(await run('sysbench --cpu-max-prime=0 cpu run') && /Invalid value of cpu-max-prime/.test(await screen()),
	'非法 --cpu-max-prime 被拒绝');
check(await run('sysbench cpu prepare') && /needs no preparation/.test(await screen()),
	'cpu prepare 什么都不做（这个测试不需要准备）');
check(await run('sysbench foo run') && /only the "cpu" test/.test(await screen()),
	'不认识的测试名会说明只有 cpu');

// ---- the package is removable ---------------------------------------
check(await run('dsixpm remove sysbench') && /removed sysbench 1\.0\.20/.test(await screen()),
	'dsixpm remove 能卸掉');
check(!(await fileExists('/usr/local/bin/sysbench')), '卸载后二进制消失');

check(errors.length === 0, '没有页面异常' + (errors.length ? '：' + errors[0] : ''));
console.log(fails ? '\n' + fails + ' FAILED' : '\nOK');
await browser.close();
process.exit(fails ? 1 : 0);
