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
];

const only = process.argv[2];
let failed = 0;

for (const [name, label] of suites) {
  if (only && name !== only) continue;
  process.stdout.write((name + ' ').padEnd(14) + label.padEnd(34));
  const code = await new Promise((resolve) => {
    const p = spawn(process.execPath, ['test/' + name + '.mjs'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (c) => {
      const pass = (out.match(/^(PASS|OK*?)/gm) || []).length;
      const fail = (out.match(/^(FAIL|HANG)/gm) || []).length;
      resolve({ c, pass, fail, out });
    });
  });
  if (code.c === 0) {
    console.log('ok   ' + code.pass + ' 项');
  } else {
    failed++;
    console.log('FAIL ' + code.fail + ' 项失败');
    console.log(code.out.split('\n').filter(l => /^(FAIL|HANG)/.test(l)).slice(0, 6).join('\n'));
  }
}

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 个套件失败`);
process.exit(failed === 0 ? 0 : 1);
