#!/usr/bin/env node
// Run every browser test suite and summarise.
import { spawn } from 'node:child_process';

const suites = [
  ['login',       '登录：login 提示、root 无密码被拒、motd'],
  ['interactive', '交互：提示符/回显/退格/^C/cd/pwd'],
  ['editor',      '行编辑：光标/词操作/历史/Tab 补全'],
  ['pipes',       '管道与重定向字节精确性'],
  ['coreutils',   'coreutils 行为与错误文案'],
  ['signals',     '信号：^C 打断 read、shell 存活'],
  ['isolation',   '内核异常隔离'],
  ['watchdog',    '焊死进程回收与会话恢复'],
  ['termios',     'termios：stty / 回显 / raw'],
  ['tools',       '用户态工具：ps/kill/env/which/date/seq/tr/tail'],
  ['newtools',    '新工具：ascii base64 tac awk top ed vi fork'],
  ['busybox',     'busybox 批次：find/expr/od/pgrep/pkill/...'],
  ['jobs',        '作业控制：^Z / jobs / bg / fg / kill %n'],
  ['m9',          '扩展用户态：grep/sed/sort/cut/uniq/diff/du/df/mv/md5sum'],
  ['nested-sh',   '嵌套 shell：sh/exit 不再被 SIGTTIN 停住'],
  ['devfs',       '/dev 与 /proc：目录可见、字符设备、major/minor'],
  ['procfs',      '/proc 模拟：version/cpuinfo/self/<pid>'],
  ['cprog',       'C 程序：Emscripten→JS、argv、文件、管道'],
  ['cwasm',       'C→wasm 工具与 JS 版行为一致（diff 对比）'],
  ['upload',      '上传文件：拖拽 / 按钮 → 当前目录'],
  ['persist',     '持久化：刷新后文件/目录/删除都还在'],
  ['tree',        '右侧文件树：展开/折叠/点击输入路径'],
  ['audit-shell', 'sh 能力审计（27 项）'],
  ['encoding',    '编码与归档：中文输入/vi/tar/二进制'],
  ['consoles',    '虚拟控制台：新建/独立/关闭标签页'],
  ['micropython', 'MicroPython：脚本 / REPL / 终端状态'],
  ['vkbd',        '虚拟键盘与中文输入框：按键注入/换行/持久化'],
  ['nano',        'GNU nano：curses 渲染/编辑/保存/搜索/中文'],
  ['viewers',     'less / more：翻页、搜索、-N、退出恢复'],
  ['games',       '娱乐程序：2048 / cmatrix（raw 模式、帧计时、退出恢复）'],
  ['rogue',       'Rogue：地牢绘制、背包、存档/读档、成绩表、干净退出'],
  ['pkg',         '包管理器：.dpk 安装/校验/依赖/冲突/卸载/持久化'],
  ['backup',      '备份/恢复：zip 快照、下载到主机、拖回来还原'],
  ['sysbench',    '跑分：sysbench cpu 测试（包安装、报告格式、分数合理性）'],
  ['perm',        '权限位：chmod/umask/执行位/属主/越权拒绝/持久化'],
  ['symlink',     '软链接：创建/解析/穿透/悬空/循环/持久化'],

  ['bsdgames',    'bsd-games：primes/caesar/morse/pom/rain/snake/gomoku/tetris'],
  ['toy',         '上传产物：/toy/<slug>/ 下无 COOP/COEP 也能跑'],
];

// usage: node scripts/test-all.mjs [SUITE] [--fast] [--jobs N]
const args = process.argv.slice(2);
const jobsArg = args.indexOf('--jobs');
const jobsValue = jobsArg >= 0 ? args[jobsArg + 1] : null;
const positional = args.filter((a, i) =>
  !a.startsWith('-') && !(jobsArg >= 0 && i === jobsArg + 1));
const only = positional[0];
const fast = args.includes('--fast');
const jobs = jobsValue ? Math.max(1, parseInt(jobsValue, 10) || 1) : 2;

// the suites that catch most regressions, for a quick loop (~4 min)
const FAST = new Set(['login', 'interactive', 'pipes', 'tools', 'signals', 'newtools', 'micropython', 'vkbd', 'nano', 'viewers', 'bsdgames', 'games', 'rogue', 'pkg', 'backup', 'sysbench', 'perm', 'symlink', 'toy']);

const selected = suites.filter(([name]) =>
  (only ? name === only : true) && (!fast || FAST.has(name)));

if (!selected.length) {
  console.error('no such suite: ' + only);
  process.exit(2);
}

// One server per worker so suites can run in parallel without sharing a page.
const ports = [];
// 8099 is the dev server; start higher so a running one does not clash
for (let i = 0; i < jobs; i++) ports.push(8110 + i);

const servers = ports.map((port) => spawn(process.execPath,
  ['scripts/serve.mjs', String(port)], { stdio: 'ignore' }));

function runSuite(name, port) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['test/' + name + '.mjs'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, BROWSIX_URL: 'http://127.0.0.1:' + port + '/' },
    });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (c) => {
      const pass = (out.match(/^(PASS|OK*?)/gm) || []).length;
      const fail = (out.match(/^(FAIL|HANG)/gm) || []).length;
      resolve({ c, pass, fail, out, name });
    });
  });
}

let failed = 0;
const queue = selected.slice();
async function worker(port) {
  for (;;) {
    const item = queue.shift();
    if (!item) return;
    const [name, label] = item;
    const t0 = Date.now();
    const r = await runSuite(name, port);
    const secs = ((Date.now() - t0) / 1000).toFixed(0) + 's';
    if (r.c === 0) {
      console.log((name + ' ').padEnd(14) + label.padEnd(34) + 'ok   ' + r.pass + ' 项  ' + secs);
    } else {
      failed++;
      console.log((name + ' ').padEnd(14) + label.padEnd(34) + 'FAIL ' + r.fail + ' 项失败  ' + secs);
      console.log(r.out.split('\n').filter(l => /^(FAIL|HANG)/.test(l)).slice(0, 6).join('\n'));
    }
  }
}

await Promise.all(ports.map((p) => worker(p)));
for (const s of servers) s.kill();

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 个套件失败`);
process.exit(failed === 0 ? 0 : 1);
