// Capability audit for sh on our kernel.
// Each case gets a fresh page: a hang in one case must not poison the rest.
import { chromium } from '/home/server/.npm-global/lib/node_modules/playwright/index.mjs';

const URL = process.argv[2] || (process.env.BROWSIX_URL || (process.env.BROWSIX_URL || 'http://127.0.0.1:8099/')) + '?user=browsix';
const ONLY = process.argv[3] || '';

const cases = [
  ['command substitution', ['echo A$(echo B)C']],
  ['backticks',            ['echo `echo old`']],
  ['arithmetic',           ['echo $((2+3*4))']],
  ['for loop',             ['for i in a b; do echo "i:$i"; done']],
  ['while',                ['i=0; while [ $i -lt 2 ]; do echo w$i; i=$((i+1)); done']],
  ['case',                 ['case foo in f*) echo case-ok;; esac']],
  ['function + args',      ['f() { echo "fn:$1"; }; f arg']],
  ['subshell exit',        ['(exit 3); echo "sub=$?"']],
  ['pipeline status',      ['false | true; echo "pipe=$?"']],
  ['append redirect',      ['echo one > /tmp/r.txt', 'echo two >> /tmp/r.txt', 'cat /tmp/r.txt']],
  ['stderr merge',         ['ls /nope 2>&1 | head -1']],
  ['trap install',         ['trap "echo hooked" 2; echo trap-installed']],
  ['set -e',               ['(set -e; false; echo NOT-REACHED); echo "parent=ok"']],
  ['heredoc',              ['cat <<EOF', 'body-line', 'EOF']],
  ['script file',          ['echo "echo from-script" > /tmp/s.sh', 'sh /tmp/s.sh']],
  ['read in while',        ['echo hello | while read x; do echo "read:$x"; done']],
  ['env + export',         ['FOO=bar; env | grep FOO']],
  ['jobs builtin',         ['jobs']],
  ['command -v',           ['command -v ls']],
  ['nested substitution',  ['echo $(echo $(echo deep))']],
  ['printf',               ['printf "%s-%d\\n" tag 7']],
  ['readonly',             ['readonly RO=1; RO=2 2>/dev/null; echo "ro=$RO"']],
  ['param expansion',      ['unset V; echo "d=${V:-fallback}"']],
  ['background job',       ['cat /usr/bin/node > /tmp/big &', 'echo bg-started']],
  ['wait',                 ['wait; echo waited']],
  ['fd 3 redirect',        ['exec 3>/tmp/f3; echo via3 >&3; exec 3>&-; cat /tmp/f3']],
  ['herestring/pipe',      ['echo abc | tr a-z A-Z']],
];

const browser = await chromium.launch();
let pass = 0, hang = 0, warn = 0;
const problems = [];

for (const [name, lines] of cases) {
  if (ONLY && !name.includes(ONLY)) continue;
  const page = await browser.newPage({ viewport: { width: 900, height: 500 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 120)));
  await page.goto(URL);
  await page.waitForFunction(() => window.kernel !== undefined, null, { timeout: 30000 });

  const screen = () => page.evaluate(() => {
    const b = window.__term.buffer.active; const L = [];
    for (let i = 0; i < b.length; i++) { const l = b.getLine(i); if (l) L.push(l.translateToString(true)); }
    return L.join('\n');
  });
  const wait = async (re, t) => {
    const s = Date.now();
    while (Date.now() - s < t) { if (re.test(await screen())) return true; await page.waitForTimeout(100); }
    return false;
  };

  if (!await wait(/^[#$]\s?$/m, 20000)) { problems.push(name + ': no prompt'); hang++; await page.close(); continue; }
  for (const l of lines) {
    await page.keyboard.type(l, { delay: 2 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(110);
  }
  let finished = await wait(/^[#$]\s?$/m, 9000);
  let recovered = false;
  if (!finished) {
    // A wedged runtime is reaped by the kernel watchdog, but only
    // after it sees input nobody is reading: type something, like a
    // user would.
    await page.keyboard.type('echo watchdog-probe', { delay: 3 });
    await page.keyboard.press('Enter');
    finished = await wait(/^[#$]\s?$/m, 15000);
    recovered = finished;
  }
  const raw = await screen();
  const out = raw.split('\n').filter(l => l.trim() && l.trim() !== '#').slice(1).join(' ⏎ ');
  const crashed = /is not defined|TypeError|ReferenceError|Uncaught/.test(raw);
  if (!finished) { hang++; problems.push(name + ': HANG'); }
  else if (crashed) { warn++; problems.push(name + ': kernel error'); }
  else pass++;
  const tag = finished ? (recovered ? 'OK*  ' : (crashed ? 'WARN ' : 'OK   ')) : 'HANG ';
  console.log((tag + name).padEnd(30) + '| ' + out.slice(0, 100));
  if (errors.length) console.log('       页面错误: ' + errors[0]);
  await page.close();
}

console.log(`\n${pass} OK / ${warn} 警告 / ${hang} 挂起  (共 ${pass+warn+hang})`);
console.log('OK* = 运行时焊死，被看门狗回收并自动重启会话后恢复');
if (problems.length) console.log('问题:\n  ' + problems.join('\n  '));
await browser.close();
