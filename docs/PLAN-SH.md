# 让浏览器里的 sh「完整」—— 规划与进展

> 2026-11-21 ｜ 依据：`test/audit-shell.mjs` 实跑 27 项 + 交互探针，非推断
>
> **进展：M6 / M7 / M8 全部完成。** 行编辑/历史/补全、termios（`stty`）、EINTR、
> 内核异常隔离、焊死进程自愈，以及**真正的作业控制**（`^Z`/`jobs`/`fg`/`bg`/`kill %n`）
> 都已落地。`npm test` 11 个套件全绿，sh 能力审计 **27/27**。

---

## 0. 先说结论

现在的 `sh` 是一个**能用的 POSIX shell**（dash），脚本语义 26/27 项实测通过，
但它离「完整」还差**三层东西**，而且每一层的难度差别很大：

| 层 | 差距 | 难度 | 工时 |
|---|---|---|---|
| **交互体验**（历史 / 行编辑 / 补全） | 完全没有 | 低（我们自己的地盘） | 3~4 人日 |
| **termios + 信号 + EINTR** | 只有壳，没有语义 | 中 | 3~5 人日 |
| **作业控制**（`^Z` / `fg` / `bg` / `%1`） | 假实现 | **高**（要改预编译 dash） | 5~8 人日 |
| 用户态补齐（`env`/`tr`/`date`/`sleep`/`ps`…） | 缺 10+ 个 | 低 | 3~4 人日 |

**建议路线：保留 dash，把工程量投在内核 + tty 上**（下文路线 A），
总计 **16~24 人日** 可交付「完整 sh v1」。理由见 §4。
如果目标是「bash 级体验」，那要换路线 C（mksh/bash → wasm），8 周起步。

---

## 1. 「完整」的验收标准

先把它定义成可执行的东西，否则会无限蔓延。分五档，每档有对应命令：

### L1 脚本语义（POSIX sh 子集）— 已达成 ~96%

```sh
echo A$(echo B)C            # 命令替换
echo $((2+3*4))             # 算术
for i in a b; do echo $i; done
i=0; while [ $i -lt 2 ]; do ...; done
case foo in f*) ...;; esac
f() { echo "$1"; }; f arg   # 函数 + 参数
(exit 3); echo $?           # 子 shell 与退出码
cat <<EOF ... EOF           # heredoc
echo hi > /tmp/x; cat /tmp/x
```

### L2 交互体验 — 未开始

```
↑ / ↓            历史上下翻
Ctrl-R           反向搜索
Ctrl-A/E/K/U/W   行首/行尾/删到尾/删到首/删词
Home/End/Delete  （同上）
← / →            行内移动（含中间插入）
Tab              文件名补全（唯一匹配直接补，多个匹配列出来）
Tab Tab          列出候选
```

### L3 作业控制 — 假实现

```
cat big &        后台启动，输出 [1] pid
jobs             列出 [1] Running / Stopped / Done 与命令行
Ctrl-Z           挂起前台任务，提示符回来
fg %1 / bg %1    前后台切换
kill %1          按 job 号发信号
%1 形式          直接当命令用
```

### L4 终端语义 — 有接口没行为

```
stty -echo       关闭回显，后续输入不回显（读密码）
stty raw         原样模式，字节立即送达进程（全屏程序的前提）
trap 'echo x' INT; ^C     trap 真的被触发
read -s pass     静默读密码
less / vim       备用屏 + 光标定位 + 窗口大小
```

### L5 健壮性 — 部分

```
脚本出错不污染 shell 状态
子进程崩溃（worker onerror）不拖垮内核
$? 在 130/141/127/126 等情况下正确
无僵尸、无泄漏（反复跑 100 次 pipeline 内存不涨）
```

**「完整 sh v1」= L1 全绿 + L2 全绿 + L3 全绿 + L4 的 stty/trap 部分 + L5 基本项。**

---

## 2. 实测基线（现状）

`node test/audit-shell.mjs` —— 每个用例独立页面，避免互相污染：

```
OK   command substitution | ABC            OK   heredoc              | body-line
OK   backticks            | old            OK   script file          | from-script
OK   arithmetic           | 14             OK   read in while        | read:hello
OK   for loop             | i:a ⏎ i:b      OK   jobs builtin         | (空)
OK   while                | w0 ⏎ w1        OK   command -v           | /usr/bin/ls
OK   case                 | case-ok        OK   nested substitution  | deep
OK   function + args      | fn:arg         OK   printf               | tag-7
OK   subshell exit        | sub=3          OK   param expansion      | d=fallback
OK   pipeline status      | pipe=0         OK   background job       | [1] + Done
OK   append redirect      | one ⏎ two      OK   wait                 | waited
OK   stderr merge         | ls: error -2   OK   fd 3 redirect        | via3
OK   trap install         | trap-installed OK   set -e               | parent=ok

26 OK / 0 警告 / 1 卡死
```

### 唯一卡死项：错误路径把 shell 焊死（真实缺陷，不是探针误判）

```sh
readonly RO=1
RO=2                 # → /bin/sh: 2: RO: is read only
echo alive           # 永远不执行
```

实测内核状态：`task1.state=1 (Running)`、`tty.readWaiter=false`、`tty.queuedBytes=11`。
也就是 **shell 进程还活着，但没有在等终端输入，也没有在跑退出流程**——它卡在错误/退出路径里了。
推测是 emterpreter 的 exit 发生在某个系统调用回调栈帧里，`Runtime.process.exit()`
的执行上下文不完整，导致 worker 静默挂起。

对「完整 sh」来说这是必须修的（属 L5）：一个普通语法错误不该焊死整个会话。
候选修法：内核加"看门狗"（进程 N 秒内既无 pending syscall 又无 worker 消息 → 判定 wedged 并杀掉）；
或给 dash 的错误路径打补丁，确保 `_exit` 在顶层调用而不是回调里。

### 这一轮顺手修掉的 3 个内核 bug（都是 POSIX 语义错，不是 dash 的锅）

| bug | 症状 | 根因 |
|---|---|---|
| `fcntl(F_DUPFD)` 实现错 | `echo x > f` 之后所有命令报 `Cannot set tty process group (Bad file descriptor)` | 上游把 `F_DUPFD` 当成 `dup3(fd, arg)`，即"精确复制到 fd=arg"；正确语义是"复制到**最小的空闲 fd ≥ arg**"。于是 dash 的 `movefd()` 把 fd 1 存到 10 时，**覆盖了它自己缓存的 tty fd**，后续 `tcsetpgrp(10)` 拿到 EBADF |
| `O_APPEND` 无效果 | `echo a > f; echo b >> f` 结果文件里只有 `b` | `RegularFile.write()` 总是传显式 position，BrowserFS 不会 append；需要 O_APPEND 时传 `null` 并跟踪标志 |
| 裸用未定义常量 `EBADF` | 任一 ioctl 打到无效 fd 就 `ReferenceError: EBADF is not defined`，**整个内核主线程挂掉**（所有进程陪葬） | 上游只在少数地方 `const X = constants.X`，我新写的 ioctl 用了裸 `EBADF` |

> 教训：**这个环境里任何内核异常都是全局故障**（内核在主线程）。所以 L5「健壮性」
> 不只是"锦上添花"，而是必须项：至少要给 `doSyscall` 加 try/catch。

---

## 3. 缺口清单

### 3.1 内核侧（真正的活）

| # | 缺口 | 现状 | 影响 |
|---|---|---|---|
| K1 | **进程组 / 会话** | 不存在；所有进程是平的 | 无法实现 `fg`/`bg`/`^Z` |
| K2 | `setpgid` / `getpgid` / `setsid` | dash 里是硬编码桩（`PROCINFO.pgid=42`） | 同上 |
| K3 | `tcsetpgrp` / `tcgetpgrp` | 我们返回常量 42 | 同上 |
| K4 | **停止状态 + `wait4(WUNTRACED)`** | 无 | `^Z` 后 shell 收不到"子进程已停止" |
| K5 | **真信号投递** | 只有 `postMessage('signalN')`；浏览器 worker 无法真正中断同步代码 | `trap`、`^C` 中断正在跑的计算 |
| K6 | **`EINTR`** | 阻塞 read 被信号打断后不会返回 | `trap` + `read` 组合失效 |
| K7 | **termios 真正生效** | `TCSETS` 接受但忽略 | `stty raw`、`read -s`、全屏程序 |
| K8 | `TIOCGWINSZ` 在用户态落地 | 内核能返回，但 emscripten 侧没取 | 程序拿不到窗口大小 |
| K9 | `SIGWINCH` | 无 | 窗口缩放时全屏程序不重绘 |
| K10 | 备用屏 / 光标控制 | 靠 xterm 直接吃 ANSI，没有 smcup/rmcup 管理 | `vim`/`less` 退出后屏幕脏 |
| K11 | `doSyscall` 无异常隔离 | 一个 `ReferenceError` 炸掉整个内核 | 单进程 bug → 全系统挂 |
| K14 | **`trap` 永不触发** | 预编译 dash 的 `sigaction` 是空桩（`___syscall174` 直接返回 0），handler 从未被登记 | `trap 'echo x' INT` 无声失效 |
| K13 | **错误路径焊死进程** | `readonly RO=1; RO=2` 后 shell 存活但永久卡住 | 一次普通错误就丢会话（见 §2） |
| K12 | `wait4` 的 `WNOHANG` | 未实现（会 `console.log('TODO')`） | `kill %1` 后的轮询 |

### 3.2 用户态（好补）

| 缺 | 说明 |
|---|---|
| `env` | dash 里是内建？实测 `/bin/sh: env: not found` → 需要提供 |
| `tr` `date` `sleep` `seq` `which` `ps` `kill` `sed` `diff` `du` `df` `mount` `id` `whoami` `pwd`(外部版) | 都是小工具，用 JS 写 |
| `stty` | 需要内核 termios 支持才有意义 |

### 3.3 交互层（完全没有）

- 历史：无（`↑` 无反应）
- 行编辑：只有退格（tty 行规程里那一点）
- 补全：无
- 多行续行：dash 打 `> ` 能工作，但历史里会被拆成多行

---

## 4. 三条路线

### 路线 A（推荐）：内核补 POSIX 进程模型 + tty 里做行编辑，保留 dash

**做什么**
1. **行编辑放 tty**（不碰 dash）：我们本来就拥有 `icanon` 的行缓冲与回显，把它扩成完整行编辑器 + 历史 + 补全。shell 只看到最终的一行——和真实终端里 `readline` 在 shell 进程内做的效果等价，但对**任何**读行的程序都生效。
2. **作业控制**：内核加 `pgid`/`sid`/停止状态/`WUNTRACED`；然后给 dash 打补丁（我们已有 `patch-dash.mjs` 的经验），把桩掉的 `setpgid`/`getpgid`/`tcsetpgrp`/`wait4` 接到内核。
3. **termios 生效 + SIGWINCH + 备用屏**。
4. **EINTR + 信号投递增强**（worker 里轮询/中断点）。
5. **补 15 个用户态命令**。

**优点**：每步都能独立交付、可回归；dash 保证 POSIX 语义（我们不用重写解析器）。
**缺点**：作业控制依赖给 2016 年的 emterpreter 产物打补丁，深度未知（见风险 R1）。
**工时**：16~24 人日。

### 路线 B：自己写 JS shell

**优点**：全控制，行编辑/补全/高亮/作业控制都是原生 JS，调试容易；顺手解决「内核异常炸全系统」。
**缺点**：POSIX 解析 + 展开 + 内建 + 作业控制，从 0 到「26 项全绿」至少 4~6 周，而且会长期落后于 dash 的正确性。
**工时**：25~40 人日。

### 路线 C：把 mksh / bash 编成 wasm

**优点**：拿到真正的工业级 shell（含行编辑、历史、作业控制、补全），一步到位。
**缺点**：依赖 M4（现代 Emscripten + libc syscall shim）先打通；browsix 的 emscripten fork 停在 2016，重建成本高。同步系统调用路径还要先端到端验证。
**工时**：30~50 人日，且前半段是纯风险。

### 决策矩阵

| | A（修内核 + dash） | B（自研 JS shell） | C（mksh→wasm） |
|---|---|---|---|
| 到 L1+L2 绿 | 1 周 | 3~4 周 | 4 周+ |
| 到 L3（作业控制）绿 | +1 周（有风险） | +2 周 | 随 shell 免费得到 |
| POSIX 正确性 | 高（dash） | 需长期打磨 | 最高 |
| 可维护性 | 中（要维护 dash 补丁） | 高 | 中（工具链复杂） |
| 风险 | 中 | 低 | 高 |
| **推荐** | ✅ 先做这个 | 只有在 A 的 R1 爆炸时才转 | 长期目标 |

**建议：A 先行，用 2 天做 M8 的 spike 验证 dash 补丁可行性**（把 `getpid`/`setpgid`/`wait4(WUNTRACED)` 打通到内核，验证 `jobs` 能显示 Stopped）。spike 失败就切 C。

---

## 5. 里程碑

### M6 行编辑 + 历史 + 补全 —— ✅ 已完成

| # | 任务 | 验收 |
|---|---|---|
| 6.1 | `src/kernel/lineedit.ts`：状态机（光标、插入、删除、词操作） | ✅ |
| 6.2 | 按键解码：CSI（`←→↑↓ Home End Delete`）、`Ctrl-A/E/K/U/W`、`Alt-B/F/D` | ✅ `test/editor.mjs` 14 项 |
| 6.3 | 重绘：ANSI 就地重绘；提示符从"进程最后输出的那一行"学来 | ✅ |
| 6.4 | 历史环 + `↑/↓` + `Ctrl-R` 反向搜索，localStorage 持久化 | ✅ |
| 6.5 | Tab 补全：命令（含 `/usr/bin` 与内建）+ 路径（含目录加 `/`） | ✅ |
| 6.6 | 与 tty 行规程整合：`icanon && echo` 时才启用；编辑器自己的写不污染提示符 | ✅ |

> 设计要点：补全数据从**内核**取（`kernel.fs.readdir` + `/usr/bin` 列表），
> 所以 tty 不需要知道 shell 的存在。

### M7 termios / 信号 / EINTR —— ✅ 已完成

| # | 任务 | 验收 |
|---|---|---|
| 7.1 | termios 状态真实生效（`echo`/`icanon`/`isig`），`stty` 可改 | ✅ 经 `/proc/tty/*` 控制面 |
| 7.2 | `TIOCGWINSZ` 端到端（补 dash 侧取 buffer） | `stty size` → `24 80` |
| 7.3 | 窗口 resize → `SIGWINCH` | ✅ 已接线（`trap` 本身见 K14） |
| 7.4 | `EINTR`：阻塞 read 被信号打断时返回 `-EINTR` | ✅ 已达成（`read` 能被打断；`trap` 另见 K14） |
| 7.5 | 内核 `doSyscall` try/catch + 进程级隔离 | ✅ `test/isolation.mjs` 通过 |
| 7.6 | 看门狗：输入排队但无人读取 → 判定焊死并回收，UI 自动重启会话 | ✅ `test/watchdog.mjs` 通过 |
| 7.7 | `EINTR`：`^C` 让阻塞中的 `read` 立即返回 | ✅ `test/signals.mjs` 通过 |
| 7.8 | `SIGWINCH`：resize 时通知前台进程与 shell | ✅ 已接线 |

### M8 作业控制 —— ✅ 已完成（比预估省：spike 直接成了实现）

| # | 任务 | 验收 |
|---|---|---|
| 8.0 | spike：确认 `kill`/`wait4` 已经把参数传给内核，只有 `setpgid`/`getpgrp` 是桩 | ✅ 工作量比预估小一半 |
| 8.1 | 内核：`Task.pgid`、`setpgid`/`getpgid`/`getpgrp`、`ps` 显示 pgid | ✅ |
| 8.2 | 内核：`Stopped` 状态 + `SIGTSTP`/`SIGSTOP`/`SIGCONT`，停止时把终端交还 shell | ✅ |
| 8.3 | 内核：`wait4` 的 `WUNTRACED`/`WNOHANG`/`WCONTINUED` + `WIFSTOPPED`/`WIFSIGNALED` 编码 | ✅ |
| 8.4 | tty：`tcsetpgrp` 真的传值（dash 补丁把 4 字节 pgid 一起发上来） | ✅ |
| 8.5 | `^Z` / `fg %n` / `bg %n` / `jobs` / `kill %n` 全链路 | ✅ `test/jobs.mjs` 19 项 |
| 8.6 | 退出时给后台任务发 `SIGHUP` | 🟡 未做（关页面时 worker 随页面销毁） |

### M9 用户态补齐 —— ✅ 已完成（除 `ln`）

已完成（`test/m9.mjs` 32 项）：

| 类别 | 工具 |
|---|---|
| 文本 | `grep -ivnclq`、`sed`（s///g、Np、Nd、正则/范围地址、-n）、`sort -rnu`、`cut -d/-c`、`uniq -cdu`、`tr -ds`、`diff`、`head`/`tail`/`wc` |
| 文件 | `ls -la`（长格式、真实 mode/属主）、`cp`（保留 mode）、`mv`（rename(2)，退回 copy+unlink）、`du`、`df`、`basename`、`dirname`、`realpath`（跟随链接）、`md5sum` |
| 进程 | `ps`（`/proc/ps`，含 PGID 与 stopped）、`kill`（`/proc/kill`） |

**`ln` 原先没做成**（内核没有 `symlink(2)`，browser-node 也没有 `binding.symlink`），
现在两处都补齐了：内核在 `fsmeta.ts` 里存链接目标，`ln -s` 可用；硬链接仍然明确拒绝
（两个目录项共用一个 inode 是底层字节存储表达不了的事）。

顺带发现并修掉的：上游 `grep` 只认 `-h`（`-c`/`-i`/`-v` 全废）、上游 `sort` 把 `-r`
当文件名、上游 `ls -l` 根本不输出长格式、`fs.rename` 的 binding 缺失导致 `mv` 崩溃。

### M10 一致性与 CI（2~3 人日）

| # | 任务 |
|---|---|
| 10.1 | `audit-shell.mjs` 进 CI，27 项全绿才算通过 |
| 10.2 | 引入 POSIX 用例集（`posixtestsuite` 里 shell 相关的子集） |
| 10.3 | 压力测试：100 次 pipeline / 1000 个进程，检查 worker 与内存泄漏 |
| 10.4 | 模糊测试：随机字节输入不崩内核 |

**合计：M6 3-4 + M7 3-5 + M8 5-8 + M9 3-4 + M10 2-3 = 16~24 人日**
（已完成 M6、M7；剩余 M8 5~8、M9 3~4、M10 2~3 人日）

---

## 6. 关键设计

### 6.1 行编辑器为什么放 tty 而不是 shell

```
键盘 ──▶ xterm.js onData ──▶ kernel.input()
                                  │
                          ┌───────▼────────┐
                          │ 行编辑器（tty） │  光标/历史/补全/重绘
                          └───────┬────────┘
                                  │ 只在按下 Enter 时
                                  ▼
                            tty 输入队列 ──▶ 进程 read(2)
```

- **如果放 shell 里**：要给 dash 打补丁实现 readline（等于重写它的输入路径），或者换 shell。
- **放 tty 里**：dash 完全不改；而且 `read`、`cat`、任何读行程序都自动获得编辑能力。
- 代价：**补全不知道 shell 语法**（不知道 `cd` 只补目录、不知道 `git` 的参数），
  只能做"文件名 + 命令名"。这个限制可以接受，且可以后续用"补全 hint"（程序注册自己的补全器）扩展。

状态机核心（伪代码）：

```
state = { buf: string, cursor: number }
onKey(k):
  if k is printable       → buf.insert(cursor, k); cursor++
  if k is Enter           → commit(buf + '\n'); history.push(buf); redrawPrompt()
  if k is Ctrl-A/E        → cursor = 0 / buf.length
  if k is Ctrl-K/U/W      → 删除到行尾/行首/前一个词
  if k is Left/Right      → cursor ± 1（要按 UTF-16 代理对跳）
  if k is Up/Down         → 从历史取一条替换 buf
  if k is Tab             → candidates = complete(buf[0..cursor]); 补全或列出
  if k is Ctrl-C          → buf=''; echo('^C\r\n'); SIGINT
  redraw()                // \r + 清行 + 重新打印提示符 + buf + 定位光标
```

难点：**重绘要知道提示符**。tty 不知道 PS1。方案：记录"最后一次换行后输出的字节"作为提示符
（dash 每轮都会在行首打印 `# `），在 `redraw()` 时原样重放。这是 `rlwrap` 的经典做法，
但要处理提示符里带 ANSI 颜色的情况（按显示宽度算光标位置）。

### 6.2 作业控制需要什么

```
session（会话，1 个）
 └─ process group（进程组，fg 一个 / bg N 个）
     └─ 进程（多个）
终端只记录一个 fg pgid（tcsetpgrp）
```

内核要改的位置：
- `Task` 加 `pgid`、`sid`；
- 新增 syscall：`setpgid(109)`、`getpgid(121)`、`setsid(112)`、`tcgetpgrp` 走 ioctl；
- `SIGTSTP`/`SIGCONT`/`SIGTTIN`/`SIGTTOU` 语义；
- `TaskState` 加 `Stopped`，`wait4` 编码 `WIFSTOPPED`（`wstatus = (sig & 0xff) << 8 | 0x7f`）。

dash 侧（`patch-dash.mjs` 的延伸）：
- 把 `___syscall57`（setpgid）、`___syscall65`（getpgrp）、`___syscall64` 的硬编码 PROCINFO
  改成真的调内核；
- `ioctl(TIOCSPGRP)` 已经能过；
- `wait4` 的 `options` 要能带 `WUNTRACED`（现在是 `TODO: non-zero options`）。

### 6.3 「真信号」在浏览器里能做到什么程度

浏览器**无法**异步中断一个忙循环（worker 里跑 CPU-bound JS 时，`postMessage` 的信号要等它让出）。
所以：
- **可以**：阻塞在系统调用上的进程（read/write/wait）—— 中断它们，返回 `EINTR`；
- **不可以**：`while :; do :; done` 这种纯计算循环 —— 只能靠 `^C` 硬杀 worker。
- 策略：`^C` 先投递信号 + 设 400ms 超时硬杀（我们已有），但在 `trap` 存在时应延长到 1s 并优先等 trap 执行。

### 6.4 全屏程序（`less`/`vim`）还差什么

1. `stty raw` 生效（M7.1）；
2. `TIOCGWINSZ`（M7.2）+ `SIGWINCH`（M7.3）；
3. 备用屏：tty 收到 `\e[?1049h/l` 时切换 xterm 的 alternate buffer（xterm 已经实现，我们只要不拦）；
4. **一个能跑的 `less`/`vim`** —— 这是用户态问题（JS 版 pager 可行，vim 需要 wasm）。

---

## 7. 测试策略

- **`test/audit-shell.mjs` 是基线**：27 项，每个用例独立页面。目标是把它变成
  `npm run audit` 并接进 CI，**任何一项从 OK 变 HANG 都算回归**。
- 补三类测试：
  1. **交互序列测试**（Playwright 按键流）：历史、补全、`^Z`、`fg`；
  2. **POSIX 用例子集**：从 `posixtestsuite` 挑 shell/内建相关用例，作为脚本跑；
  3. **压力/泄漏**：循环 100 次 `cat|wc`、派生 1000 进程，检查 `kernel.tasks` 数量与 worker 数回落。
- **模糊测试**：随机字节进 tty（不是随机命令），保证内核不崩——对应 K11。

---

## 8. 风险

| # | 风险 | 概率 | 影响 | 应对 |
|---|---|---|---|---|
| R1 | ~~dash 补丁做不出真作业控制~~ | — | — | ✅ 已消除：只改 `setpgid` 一处，`kill`/`wait4` 本来就是通的 |
| R2 | 浏览器无法异步中断 CPU 忙循环 | 高 | 中 | 明确"信号只对阻塞中的进程生效"，文档写清 |
| R3 | 行编辑器与 dash 的 `PS2`/多行、以及程序自己读终端冲突 | 中 | 中 | 只在 `ttyFgPid === shellPid` 且无前台任务时启用编辑器 |
| R4 | 提示符检测（redraw 时重放 PS1）在带颜色/宽度时错位 | 中 | 低 | 用 xterm 的 `unicode` 宽度；先支持纯文本 PS1 |
| R5 | 补 15 个工具拖长工期 | 高 | 低 | 分批，先 `env`/`tr`/`date`/`sleep`/`ps`/`kill` |
| R6 | 内核异常仍然全局崩（K11） | 中 | **高** | M7.5 优先做，且加全局 `window.onerror` 兜底 |
| R7 | 错误路径焊死会话（K13，已复现） | **已发生** | 高 | M7.6 看门狗 + dash 错误路径补丁；同时保留"重启"按钮兜底 |

---

## 9. 建议的执行顺序（三周视图）

```
第 1 周  M6 全部（行编辑/历史/补全）           ← 用户感知提升最大
         M7.5 内核异常隔离                      ← 先止血
第 2 周  M7.1~7.4（termios/信号/EINTR）
         M8.0 spike（2 天，决定路线是否要换）
第 3 周  M8 作业控制（若 spike 成功）
         M9 用户态补齐 + M10 CI 固化
```

**两周后应该能看到**：`↑` 翻历史、`Tab` 补全、`stty -echo` 有效、`trap ... INT` 能被 `^C` 触发；
三周后 `^Z`/`fg`/`bg`/`jobs` 可用。

---

## 10. 本轮实现记录（2026-11-21 夜）

| 项 | 结果 |
|---|---|
| K11 内核异常隔离 | `doSyscall`/消息处理加 try/catch；注入异常后系统仍可用（`test/isolation.mjs`） |
| K13 焊死进程 | 看门狗：前台进程有输入排队却无人读取 2.5s → 回收；前端自动重启会话（`test/watchdog.mjs`） |
| EINTR | `^C` 让阻塞中的 `read(2)` 立即返回 -EINTR（`test/signals.mjs`） |
| SIGWINCH | resize 时通知前台进程与 shell |
| termios | 新增 `/proc/tty/{echo,icanon,isig,size,pgrp}` 控制面 + `stty` 工具（`test/termios.mjs`） |
| M6 行编辑 | 14 项断言：光标/词操作/历史/`Ctrl-R`/Tab 补全（`test/editor.mjs`） |

### 尝试过但没走通：IndexedDB 持久化

想用 `OverlayFS(IndexedDB, XmlHttpRequest)` 让 `/home` 刷新后还在。实测失败：

```
XmlHttpRequest 后端没有 initialize()（kernel.Boot 里其实是可选调用）
→ 补上判空后，OverlayFS 初始化抛 "_this.init is not a function"
```

这个 browserfs-browsix-tmp 0.5.15 fork 的 `OverlayFS`/`IndexedDB` 组合在这条路径上不成立。
已回退到内存可写层，持久化仍留在 M3。若要继续，两条路：升级/替换 BrowserFS，
或者自己写一层"内存 FS + 定时把脏文件写进 IndexedDB"的镜像层（避开 OverlayFS）。

### 本轮踩到并修掉的三个底层 bug

1. **`new Buffer(arrayBuffer)` 不共享内存。** bundled Buffer 会**复制**，于是内核
   `pread` 里"文件写入 Buffer → 返回 abuf"的链路对任何直接写字节的设备（我们的
   `/proc` 文件）都变成了全零。修法：给合成文件加一条 `fillBytes(Uint8Array)` 快路径，
   绕开 Buffer。
2. **CSI 解析提前收尾。** `'['` 本身落在 final-byte 区间（`@..~`），两字节前缀
   `ESC [` 会被误判为完整序列，结果方向键变成往行里插 "D"。修法：要求 `ESC [` 后
   至少还有一个字节，且只在参数区结束（`0x30-0x3f` 之外）时才收尾。
3. **编辑器重绘污染"提示符"。** 提示符是从"进程最后写的那一行"学来的；编辑器的
   重绘也走同一条输出通道，于是提示符越滚越长（`# `→`# a`→…），屏幕上出现
   `hheheaheadhead` 这种叠加。修法：编辑器用 `writeEditor()` 写，不参与提示符跟踪。

## 11. 修复记录：`sh` 一敲就被停住（2026-11-22）

**症状**：在提示符下输入 `sh`，得到 `[1] + Stopped (tty input) sh`，嵌套 shell 起不来；
另外**空回车会让 shell 直接退出**。

**四个叠加的原因**，修一个只是把问题推给下一个：

1. **`SIGTTIN` 语义缺一半**：终端只应该停*后台*进程组。内核之前对前台组也发 SIGTTIN，
   于是子 shell 在 `setjobctl()` 自检时把自己停住。→ 前台组忽略 TTIN/TTOU。
2. **tty 只记一个待处理读**：父 shell 阻塞在 read 上时，嵌套 shell 再 read 会把父的
   回调覆盖掉。→ 改成 reader 列表，按「前台进程 pid → 前台进程组 → 最近」的顺序投递。
3. **fork 出来的子进程共用父的终端描述符**：`TtyFile` 记着自己属于哪个进程组，
   而 fork 是共享对象，于是嵌套 shell 的读看起来属于父进程。→ fork 时为子进程重建
   终端描述符（`pgid`/`pid` 闭包指向子任务）。
4. **tty 写入走 Buffer 会丢字节**：bundled Buffer 既不是 `Uint8Array`，索引访问又和
   底层存储不一致，导致嵌套 shell 的输出（`echo inside-nested`）被静默吞掉。
   → 内核 pwrite 增加 `putBytes(Uint8Array)` 快路径，与 `/proc` 设备的读路径对称。

**第五个原因（空回车退出的直接原因）**：`submitEditedLine()` 对空行会往队列里塞一个
**零长度 buffer**，而 `drain()` 把「读到 0 字节」当作 EOF——于是 `process.exit()` 被当成
`read()` 返回 0，shell 认为输入结束就退出了。修法：空行只投递 `\n`，且 `drain()` 跳过
零长度条目。回归断言加在 `test/interactive.mjs`（空回车）与 `test/nested-sh.mjs`（嵌套内空回车）。

**第六个原因（提示符堆叠）**：编辑器重绘时要重放提示符，而提示符是"进程最后写的那一行"。
编辑器自己的换行原先不参与跟踪，于是每次空回车后提示符又被 dash 写了一遍、追加到同一串上
（`# ` → `# # ` → …），下一次按键重绘就把 `# # # # # # ls` 整个画出来。
修法：`writeEditor()` 遇到换行时把提示符记录清空（换行确实移动了光标，但编辑器写的内容
不是 shell 输出）。回归断言：空回车后输入命令，屏幕上不能出现同一行多个提示符。

**顺带发现的 dash 限制**：`exit` 内建在命令执行上下文里调用 `_exit()` 会卡死
emterpreter（`Ctrl-D` 的 EOF 路径没事）。现在 `exit`/`exit N` 在 tty 层拦下来、
由内核直接结束该 shell 任务；嵌套时结束的是**最内层**那个 shell。

**已知遗留**：嵌套 shell 会打印 `can't access tty; job control turned off`——dash 在
子 shell 里拿不到终端前台组，于是自己关掉作业控制。嵌套 shell 的命令、`exit`
都正常，只是里面不能用 `^Z`/`fg`。这是 dash 的保守行为，不是内核错误。

## 12. 需要你拍板

1. **优先顺序**：先做「手感」（M6 行编辑，1 周内可感知）还是先做「正确性」（M7 内核语义）？
   我建议 M6 先行——它不依赖任何风险项，且立刻让系统"像个终端"。
2. **作业控制值不值得为它改 dash**？如果 R1 spike 失败，是接受「没有 `^Z`/`fg`」的 v1，
   还是直接转路线 C（mksh → wasm，工期翻倍但一步到位）？
3. **用户态要不要引入 wasm busybox**？它能一次提供 100+ 命令，但依赖 M4 工具链。
   短期用 JS 手写 15 个够用。

---

## 附：本轮审计脚本

```bash
node test/audit-shell.mjs              # 27 项能力审计（每个用例独立页面）
node test/probe-interactive.mjs        # 历史/read/后台/^Z/readonly 探针
node test/probe-read.mjs               # 交互式 read 内建验证
```
