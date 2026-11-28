// MicroPython: script mode, the REPL, and the terminal state it leaves
// behind.  The binary is a real wasm module built by
// scripts/build-micropython.mjs; without it the suite is a no-op.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';
import { isKnownNoise } from './noise.mjs';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
const errors = [];
page.on('pageerror', e => { if (!isKnownNoise(e.message)) errors.push(e.message); });
await page.goto(process.argv[2] || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/') + '?user=browsix');
await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });

const screen = () => page.evaluate(() => {
  const b = window.__term.buffer.active; const L = [];
  for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
  while (L.length && !L[L.length - 1].trim()) L.pop();
  return L.join('\n');
});
const wait = async (re, t = 20000) => {
  const s = Date.now();
  while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); }
  return false;
};
const promptCount = async () => (await screen()).split('\n').filter(l => /^[$#]\s?$/.test(l)).length;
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

await wait(/^[$#]\s?$/m, 30000);

if (!(await wait(/MicroPython/, 1000)) && !(await (async () => {
  await page.keyboard.type('micropython-w -c "print(0)"', { delay: 2 });
  await page.keyboard.press('Enter');
  return wait(/\n0\s*\n/, 15000);
})())) {
  console.log('FAIL micropython is not installed (run node scripts/build-micropython.mjs)');
  await browser.close();
  process.exit(1);
}

// ---- script mode -------------------------------------------------------
await run('micropython-w -c "print(6*7)"');
check(await wait(/\n42\s*\n/, 8000), 'micropython -c runs code');

await run('python -c "import sys; print(sys.implementation.name, sys.platform)"');
check(await wait(/micropython dsix/, 8000), 'python alias, sys.platform is dsix');

await run('mpy -c "print(sum(i*i for i in range(5)))"');
check(await wait(/\n30\s*\n/, 8000), 'mpy alias');

await run('printf "def f(n):\\n    return 1 if n < 2 else n*f(n-1)\\nprint(f(10))\\n" > /tmp/fact.py');
await run('micropython-w /tmp/fact.py');
check(await wait(/\n3628800\s*\n/, 8000), 'runs a script file, recursion works');

await run('cd /tmp; echo rel > rel.txt; micropython-w -c "print(open(\'rel.txt\').read().strip())"');
check(await wait(/\nrel\s*\n/, 8000), 'relative paths resolve against the shell cwd');
await run('cd /home/browsix');

await run('micropython-w -c "import math, json, re, time, random, struct, collections, binascii; print(\'stdlib ok\')"');
check(await wait(/stdlib ok/, 8000), 'standard library imports');

await run('micropython-w -c "print(1/2, 2**100)"');
check(await wait(/0\.5 12676506/, 8000), 'floats and big integers');

await run('micropython-w -c "d=open(\'/dev/urandom\',\'rb\').read(8); print(len(set(d)) > 1)"');
check(await wait(/\nTrue\s*\n/, 8000), '/dev/urandom works');

await run('micropython-w -c "print(open(\'/etc/hostname\').read().strip())"');
check(await wait(/\nbrowsix\s*\n/, 8000), 'reads files through the VFS');

await run('micropython-w -c "print(\'x\')" | wc -l');
check(await wait(/\n\s+1\s*\n/, 8000), 'output goes through a pipe');

await run('micropython-w -c "raise SystemExit(3)"');
await run('echo rc=$?');
check(await wait(/rc=3/, 8000), 'exit status is propagated');

// ^C also stops a script that is stuck in a loop
await page.keyboard.type('micropython-w -c "while 1: pass"', { delay: 3 });
await page.keyboard.press('Enter');
await page.waitForTimeout(1500);
await page.keyboard.press('Control+C');
check(await wait(/KeyboardInterrupt[\s\S]*\n[$#] /, 15000),
  '^C kills a script stuck in a loop (traceback, then the shell prompt)');

// ---- REPL --------------------------------------------------------------
await page.keyboard.type('micropython-w', { delay: 5 });
await page.keyboard.press('Enter');
check(await wait(/>>> /, 15000), 'REPL starts');

await page.keyboard.type('1+1', { delay: 30 });
await page.keyboard.press('Enter');
check(await wait(/>>> 1\+1\s*\n2/, 10000), 'REPL evaluates and echoes');

await page.keyboard.type('1/0', { delay: 20 });
await page.keyboard.press('Enter');
check(await wait(/ZeroDivisionError/, 10000), 'exceptions are reported');
check(await wait(/>>> $/m, 10000), 'REPL survives an exception');

// backspace is handled by microPython's line editor, not the kernel
await page.keyboard.type('123x', { delay: 30 });
await page.keyboard.press('Backspace');
await page.keyboard.press('Enter');
check(await wait(/\n123\s*\n/, 10000), 'backspace edits the line');

// ^C interrupts a running loop: the kernel holds the interrupt until the
// interpreter asks for it (it cannot deliver a signal to wasm)
await page.keyboard.type('while 1: pass', { delay: 20 });
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
await page.keyboard.press('Enter');          // blank line starts the block
await page.waitForTimeout(1200);
check(await wait(/^>>> while 1: pass$/m, 5000), 'an infinite loop is running');
await page.keyboard.press('Control+C');
check(await wait(/KeyboardInterrupt/, 8000), '^C interrupts the loop');
check(await wait(/>>> $/m, 8000), 'the REPL survives a KeyboardInterrupt');

// ^C cancels the line and prints a fresh prompt
await page.keyboard.type('nonsense', { delay: 20 });
await page.keyboard.press('Control+C');
await page.waitForTimeout(400);
await page.keyboard.type('print("alive")', { delay: 20 });
await page.keyboard.press('Enter');
check(await wait(/alive/, 10000), '^C does not kill the REPL');

// ^D leaves the REPL and the shell gets a usable terminal back
await page.keyboard.press('Control+D');
check(await settle(15000), '^D returns to the shell');
await page.keyboard.type('echo shell-ok', { delay: 20 });
await page.keyboard.press('Enter');
check(await wait(/shell-ok/, 10000), 'the shell still works after the REPL');
await page.keyboard.type('stty -a 2>/dev/null | head -1; echo tty-back', { delay: 2 });
await page.keyboard.press('Enter');
check(await wait(/tty-back/, 10000), 'terminal usable after ^D');

check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors[0] : ''));

await browser.close();
console.log(fails ? fails + ' failed' : 'all passed');
process.exit(fails ? 1 : 0);
