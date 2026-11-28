# 接下来做什么

> 写给"上下文被压缩之后的我"。先读这一页，再动手。

## 0. 一分钟状态

- 仓库：`/home/server/dsh-workspace/browsix-posix`，最新提交见 `git log -1`
- 系统：浏览器里的 POSIX（JS 内核 + dash + 109 个本地程序），**27 个测试套件全绿**
- 双终端：标签栏「串口 ttyS0」（只读内核日志）+「终端 tty1」（交互）
- 提示符：root `#`，普通用户 `$`（按账号设 PS1，不看 `getuid()`——浏览器里那个永远是 0）
- 参赛形态：B 站 TOY 平台（`/toy/<slug>/` 子路径、严格上传规则）**或** 自有站点 `br.dhihwi1923.qzz.io`（有 COOP/COEP，完整功能）
- 提交物：`npm run build` 自动产出 `dist-toy/` + `toy.zip`（8.1 MB，index.html 8 KB）
- 现状一句话：**沙箱里 shell / 管道 / 全部 JS 工具可用；C/wasm 程序需要 SAB，沙箱里不可用**

## 1. 速查

```bash
npm run serve          # 开发服务器 :8099（前端 + 完整模式）
npm run build          # 构建 dist/ + fs.data + dist-toy/ + toy.zip
npm test               # 快速子集，~56 秒（login/interactive/pipes/tools/signals/newtools/toy）
npm run test:all       # 全部 24 个套件，~4 分钟（2 路并行）
npm run cc -- x.c      # 编 C → wasi-sdk 真 wasm（需要 SAB）
npm run cc-js -- x.c   # 编 C → Emscripten wasm2js（也需要 SAB）
npm run pack:toy       # 只重新打包提交物
node scripts/fetch-micropython.mjs   # 拉 MicroPython 1.26.1（upstream/ 不入库）
node scripts/build-micropython.mjs   # 编 micropython-w（npm run build 会自动调）
```

页面参数：`?user=NAME` 自动登录并跳过落地页；`?skip=1` 只跳过落地页。

## 2. 架构速查（别再重新发现）

| 东西 | 在哪 / 是什么 |
|---|---|
| 内核 | `src/kernel/kernel.ts`（~3700 行），单线程主页面 |
| 进程 | 每个进程一个 Web Worker（blob URL） |
| shell | dash，**2016 年的 emterpreter 构建**（`vendor/`），fork = 复制解释器堆 |
| JS 运行时 | browser-node（`scripts/patch-node.mjs` 打 7 个补丁） |
| 文件系统 | `dist/fs.data`（stored ZIP，183 条目，7.0 MB）→ BrowserFS `ZipFS` + InMemory overlay |
| 挂载 | `BootZip('./fs.data')`（`src/kernel/kernel.ts`），全部相对路径 |
| 能力检测 | `web/terminal.js` 算 `caps`，写 `/etc/browsix-caps`，`caps` 命令读它 |
| 落地页 | `web/index.html` 的 `#landing`，`web/terminal.js` 的 `wireLanding()` |
| 演示 | `src/bin/tour.js`（`tour` 命令） |
| 测试 | `test/*.mjs`，`scripts/test-all.mjs` 并行跑，端口 8110+ |
| 串口日志 | `src/kernel/klog.ts`（64 KB 环）+ `src/kernel/serial.ts`（`/dev/ttyS0`） |
| 前端标签 | `web/index.html` 的 `#tabs`，`web/terminal.js` 的 `showTab()` 与轮询 |

**沙箱模式（无 SAB）实测结论**：内核启动、login、dash、管道、所有 JS 工具都正常；`hello-w`/`hello-c` 报
`needs SharedArrayBuffer` 后退出。原因：wasm 宿主用 `Atomics.wait` 阻塞；dash 用 emterpreter 的
`EmterpreterAsync` 挂起，不需要 SAB。

## 2.5 编码与二进制（今晚做完的）

- 终端输入输出全程按字节走：`tty.input()` 用真正的 UTF-8 解码交给行编辑器，提交时用
  `utf8ToBytes`（原来是 `charCode & 0xff`，中文一提交就变成乱码/续行）
- raw 模式（vi）不再逐字节投递：一次按键作为一个 Buffer 交给读者，否则每个字节都是
  非法的 UTF-8 片段，`vi` 里存下来全是 U+FFFD
- 行编辑器按显示宽度算光标（CJK = 2 列），退格/左右移动跨代理对
- `vi` 同样按宽度布局，状态栏和截断都按列算
- `wc -c` 真正数字节；`od` / `xxd` 以二进制读文件（`xxd -r` 也以二进制写）
- `tar`：ustar + GNU 长文件名，`-cf/-tf/-xf`、`-C`、stdin/stdout，二进制 round-trip
  用 md5 验证过（`test/encoding.mjs`）

## 2.6 MicroPython（今晚做完的）

`python` / `mpy` / `micropython` 都是 `micropython-w`（wasm，454 KB）的拷贝，
不是包装脚本——这个 dash 的 `exec` 跑不了 wasm 程序，包装脚本会成为前台组里
的第二个进程（见下）。

- 端口：`ports/unix` + `variants/dsix`（wasi-sdk），补丁只有一个文件
  `unix_mphal.c`（去掉 sigaction，`mp_hal_stdio_mode_raw/orig` 改成 trap 900）
- 关键坑：wasm 的 `setjmp` 需要 `-mllvm -wasm-enable-sjlj -fwasm-exceptions -lsetjmp`
- 顺带修掉的系统级问题（**所有 wasm 程序都受益**）：
  - 相对路径：wasi-libc 的 `getcwd()` 永远是 `/`，相对路径全落到根目录。现在宿主
    「先 cwd、后根」解析，`open("x")` 可以用
  - `path_open` 的访问模式：wasi-libc 传的 rights 是 0，`O_CREAT|O_TRUNC` 会在内核
    报 "Unknown file open flag: 576"。现在按 oflags 推断写权限
  - `/dev/random`、`/dev/urandom`：新设备，`import random` 需要
  - 同步 trap 的 `ioctl` 少传了一个参数（`cb is not a function`），从来没被走过
- `^C` 打断：内核不投递信号而是记 `pendingSigint`，解释器每 65536 次跳转调
  trap 901 取；取到就清标志（`sigintAck`），这样 300–400ms 的兜底 kill 不会
  误杀已经回到提示符的 REPL。卡在 `input()` 里时，内核中断 read，`unix_mphal.c`
  的读循环把 `EINTR` + pending 转成 `CHAR_CTRL_C`
- `python`/`mpy`/`micropython` 是**同一份二进制的拷贝**，不是 shell 包装脚本：
  这个 dash 的 `exec` 跑不了 wasm，包装脚本会变成前台组里的第二个进程，`^C`
  会先把包装脚本打死
- 已知限制：`os.getcwd()` 返回 `""`（MicroPython 的 vfs_posix 把启动目录当成 `/`）；
  `sum(range(10**8))` 这种长时间不进分支的单条字节码要等它回到分支点才响应
- JS 构建（`--js`）：能编译能链接，Emscripten 运行时启动即断言失败，**没做完**

## 3. 待办

### P0 — 参赛前必须做

**P0-1 真机验证（阻塞：没有 TOY 权限）**

申请到权限后第一件事，用 `dist-toy` 在真容器里确认：

- [ ] blob Worker 能创建（browser-node 的进程模型依赖它）
- [ ] 7 MB `fs.data` 能下载/解码（低端机 < 5 s？）
- [ ] 键盘输入、中文输入法、粘贴（虚拟键盘 + `中` 输入框已实现，等真机确认输入法合成）
- [ ] 手机竖屏布局（树默认关闭、工具栏不溢出；`test/vkbd.mjs` 里 390×844 的视口已覆盖布局）
- [ ] `caps` 报告和预期一致

验收：在 TOY 里能登录、跑 `tour`、`vi` 保存文件。

---

**P0-2 静默日志模式**

现在内核有 78 处 `console.log`，大多是 `TODO:` 噪声，DevTools 里很脏。

- 方案：`web/terminal.js` 启动时若 `!params.has('debug')`，把 `console.log/info` 换成空函数，保留 `console.error`/`warn`
- 文件：`web/terminal.js`
- 验收：默认打开控制台只剩错误；`?debug=1` 恢复全部
- 顺带：把内核的 `console.log` 也写一份进 `klog`（P1-1 已做好环，只差接线）

估计：10 分钟 + 接线 30 分钟。

---

**P0-3 演示视频**

- 脚本已写好：`docs/DEMO.md`（3 分钟，含台词和"不要做的事"）
- 还缺：录屏、封面图、B 站简介文案
- 注意：不要在沙箱环境演示 wasm 程序；不要在视频里声称能跑 Linux 二进制

---

**P0-4 介绍页「下次不显示」（✅ 已做）**

- 复选框 `#landing-never` 在「进入终端」下面；勾选后再进入，把 `browsix.landing.skip=1` 写进 localStorage
- 下次访问直接进终端（终端照常在后台启动，不额外花时间）
- 找回方式两条：工具栏新加的「关于」按钮；或地址后加 `?landing=1`（`#landing` 也行），强制显示并清掉记忆
- 「清空存储」只清文件，不动这个键——否则每次清存储都要重新看一遍介绍
- 沙箱里 localStorage 被禁时静默降级：每次都显示
- 测试：`test/toy.mjs` 末尾 4 项（记住选择 / 再访问跳过 / 关于按钮 / `?landing=1`）

---

### P1 — 系统功能（规划已完成，未开工）

**P1-1 串口标签 0 + `/dev/ttyS0`（✅ 已做）**

已实现：`KernelLog` 64 KB 环，记录 boot / exec / fork / exit；`/dev/ttyS0` 是字符设备 4,64，
`head -3 /dev/ttyS0` 可读；前端标签栏两个标签，切到串口标签时按 cursor 拉取增量。
下一步只剩「把 `console.log` 也接进环里」。

原计划（保留作背景）：

- 内核启动 / 进程创建退出 / 看门狗 / 持久化事件写进 64 KB 环形缓冲
- `/dev/ttyS0` 可读（`cat /dev/ttyS0` 看到滚动日志），写入忽略
- 前端标签 0 用一个独立的只读 xterm 渲染这个缓冲
- 顺带把 `console.log` 导到这里（配合 P0-2）

涉及：`src/kernel/kernel.ts`（日志环 + 设备节点）、`src/kernel/vfs.ts`（`/dev` 树）、`web/terminal.js`（标签栏 + 第二个 xterm）

验收：开机后标签 0 能看到 `task 1 (login) started`；`cat /dev/ttyS0` 在 tty1 里也能读到。

估计：1.5 天（A 阶段标签栏 + B 阶段串口）。

---

**P1-2 多虚拟控制台（✅ 已做，默认隐藏）**

> 现在标签栏只显示「串口 ttyS0」和「tty1」。加 `?consoles=1` 恢复 `+` / `×`；
> 想永久打开，把 `web/terminal.js` 里的 `consolesEnabled` 改成 `true`。

- `Kernel.consoles: Console[]`：每个控制台 = 一个 `Tty` + 一个 `LineEditor` + 自己的
  `shellPid` / `fgPid` / `wedgedSince`
- `Task.console` 在 spawn/fork 时继承；`/dev/tty` 解析成调用者的控制台，
  `/dev/tty1..8` 是固定节点（字符设备 4,N）
- 作业控制跟着 tty 走：`setForegroundPgrp(tty, pgid)`、`signalForeground(tty, sig)`、
  `stopTask`/`exit` 都按任务的 console 找前台
- 看门狗按控制台各跑一份
- 前端：`+` 新建（`Ctrl+Shift+T` 也行）、标签上的 `×` 关闭（控制台 0 不能关）；
  关闭 = SIGHUP 该控制台的进程 + 槽位标记 `dead` 供复用（id 不会无限增长）
- `ps` 在任一标签里都能看到所有控制台的进程（同一个内核，不是多个会话）

验收：`test/consoles.mjs`（17 项）：新建/自动登录/`cd` 互不影响/`ps` 两个 shell/
`/dev/tty2` 设备号/关闭回收进程/槽位复用。

---

### P2 — 技术债 / 增强

**P1-3 nano 移植（✅ 已做）**

真的 GNU nano 8.7.1 + ncurses 6.4，编译成 wasm，装在 `/usr/bin/nano` 和 `/usr/bin/pico`。
`^O`/`^X`/`^K`/`^U`/`^W`/`^G`、多缓冲区、UTF-8 都能用；`test/nano.mjs` 21 项。

顺带通了 wasm 用户态的终端地基（`vendor/wasi-compat/`）：`termios`/`tcgetattr`、
`TIOCGWINSZ`、`sigaction`、`getcwd`/`realpath`、`mkstemp`、`getpwuid`。
还修了两个真 bug：`poll_oneoff` 原来是空壳（方向键被拆成字母）、`path_filestat_get`
读错 `st_mode` 偏移（目录被当成普通文件）。

细节与限制见 [`docs/NANO.md`](NANO.md)。剩下的：SIGWINCH 到不了 wasm（改窗口后按 `^L` 重绘）、
speller/linter/formatter 关掉（WASI 没有 fork）。

---

**P2-1 emterpreter / dash 重编（❌ 探针不通过，卡在工具链）**

结论和证据都写进 `docs/BENCH.md` 了，要点：

- `EMTERPRETIFY` 在 emscripten **1.39.16 还在，1.39.17 被删**（逐版本查 `src/settings.js`）
- 但 1.39.16 上仍然报 `EMTERPRETIFY is not supported by the LLVM wasm backend`——
  它要 **fastcomp** 后端，而现在的 emsdk 不再发布 fastcomp SDK（`emsdk list --all` 0 条）
- 拿到 fastcomp 只能从源码编 LLVM，小时级

所以 dash 0.5.12 重编、以及"沙箱里跑 C 程序"都**暂时没有路径**。
现有 2016 dash 是最后一份 emterpreter 构建，别弄丢（`vendor/` 里有）。

顺带测到的性能（`bench.c`，level 5）：

| 形态 | 分数 | 相对 native |
|---|---|---|
| native gcc -O2 | 42.7 | 100% |
| wasm（完整模式） | 42.5 | 99.5% |
| wasm2js（沙箱模式） | 15.9 | 37% |

**不要把「性能接近原生」写进沙箱场景的宣传**，那是完整模式才成立的。

若将来还想换新 shell，可行路线只有两条：wasm2js + asyncify（没有真 fork，得重写管道的实现），
或者放弃 dash 换一个纯 JS 的 shell（`wash`/`hush` 之类，工作量另算）。

**P2-2 fork 语义补完（JS 模拟版）**

- [ ] 无 shebang 的 `.js` 脚本也能被 fork（现在要求第一行 `#!/usr/bin/env node`）
- [ ] 继承 fd 3+（现在只传 stdio 0/1/2）
- [ ] `fork.waitpid` 支持指定 timeout

文件：`scripts/patch-node.mjs`（`modFork`）

---

**P2-3 补测试**

- [ ] `test/cwasm.mjs` 覆盖 `opendir`/`readdir`（现在只测了 write/read）
- [ ] C++ `--exceptions` 的 try/catch（现在只在手工验证过）
- [ ] `more` / `less` 分页器（现在没有自动化）
- [ ] `tar`（还没实现，见"已否决"）

---

### P3 — 已否决 / 不做

| 想法 | 结论 |
|---|---|
| 换成 bash | **不做**。bash 的 fork 依赖更重，emterpreter 已被删除，工具链得回到 1.38；交互层面 dash 足够，差异只在脚本语法（数组、`[[`） |
| 桌面 / 窗口管理器 | 不做。v86 类作品的主场，追不上，且会把"轻"变成"半成品" |
| `tar` | 暂缓。写二进制时 JS 字符串会按 UTF-8 编码，字节会坏；需要内核先支持二进制写 |
| 声称能跑 Linux 二进制 | 绝对不要。不能跑，那是 v86/Toy Linux 的卖点 |

## 4. 坑清单（踩过的，别再踩）

| 坑 | 说明 |
|---|---|
| browser-node 的 `*Sync` fs 全坏 | 一律用异步 `fs.readFile`/`writeFile` |
| `new Buffer(str, 'utf8')` 是桩 | 用 `new Buffer(len)` + `writeUInt8` 逐字节填 |
| 写完立刻 `process.exit()` 会丢输出 | 在 write 回调里退出 |
| 工具"自然结束"可能不退出 | 显式 `process.exit`；否则 `cal \| head -2` 会挂住 shell |
| tty 的 raw 模式曾重复投递按键 | 已修（`tty.ts` 的 `inputByte`），别改回去 |
| 测试里"数提示符行"是错的 | 终端原地重写当前行，行数不变；判断"最后一行是提示符" |
| 测试端口 | 套件用 8110+，8099 是开发服务器，8100 是沙箱用的普通静态服务器 |
| `npm run build` 会清空 `dist/` | `cc` 编出来的程序要重编（`cc` 会自动重新打包 `fs.data`） |
| 沙箱页的旧副本 | `.scratch/site/toy/demo` 是手动拷的，改完要重新 `cp` |
| 落地页会吞按键 | 只拦 Enter；`?user=`/`?skip=1` 直接跳终端 |

## 5. 文档索引

| 文件 | 内容 |
|---|---|
| `README.md` | 总览、两种运行模式、命令表 |
| `docs/STATUS.md` | 沙箱适配的状态报告（含实测数据） |
| `docs/PORTING.md` | 怎么写/编 C 和 C++（含 `--exceptions`、opendir） |
| `docs/TOOLS.md` | 全部命令清单（从构建产物生成） |
| `docs/DEMO.md` | 3 分钟演示脚本 + 台词 |
| `docs/PLAN-SH.md` | shell 能力的详细计划与已知限制 |
