# 在浏览器里运行 POSIX 系统 —— 基于 Browsix 的工程规划

> 版本 0.1 ｜ 2026-11-21 ｜ 结论依据：本地实机验证（Chromium 148 / Node 24），非资料推断

---

## 0. 一句话结论

> **更新（2026-11-21 晚）：M1 已完成，浏览器里已经有一个真终端了。**
> 交互 shell、管道、`^C`、`cd`/`pwd`、退出码全部可用；同时修掉了上游 3 个内核 bug
> 和 2 个用户态 bug。详见 [README](../README.md) 与 `test/demo.png`。
> 下文保留原始规划（含当时的判断与估算），已完成项以 ✅ 标注。

![浏览器里的 POSIX 终端](../test/demo.png)


**可行，而且我已经把基线跑通了。** 用 npm 上的 `browsix@0.9.2` + 现代构建链（esbuild 取代 2016 年的 gulp/bower），内核在今天版本的 Chrome（148）里成功启动，并且正确执行了 `ls /`、`ls /usr/bin | wc -l`、`echo hello | cat`、`sha1sum` —— 也就是 dash shell、管道、多进程、信号、文件系统全部工作。

但 Browsix 开箱给你的不是"系统"，而是"命令行执行器"：它只支持一次性执行命令 + 抓 stdout，**没有终端（tty）**，所以跑不了交互式 shell、作业控制、`vim`/`less`/`top`。这是本项目第一个、也是最重要的缺口，**现已补齐** —— 补上 tty 之后，Browsix 才从 demo 变成可用的浏览器操作系统。

---

## 1. 我做了什么验证（可复现）

不是查文档，是实际构建 + 无头浏览器跑通：

| 步骤 | 做法 | 结果 |
|---|---|---|
| 取源码 | `git clone https://tvv.tw/https://github.com/plasma-umass/browsix.git` | ✅ 最后提交 2019-04（上游已停更 7 年） |
| 拿到预编译内核 | `npm pack browsix@0.9.2`（npmmirror） | ✅ 包内自带 `lib-dist/lib/kernel/kernel.js`、`browser-node.js`、28 个 coreutils、`dash.js`、`ld.js` |
| **绕开 2016 构建链** | 用 `esbuild` 直接打包 `src/kernel/kernel.ts` | ✅ **54ms 打包成功**，无需 node 8 / gulp 3 / bower / Polymer |
| 组装根文件系统 | 手工铺 `fs/{bin,usr/bin,boot}`，`xhrfs-index` 生成 `index.json` | ✅ |
| 静态服务 | `python3 serve.py`，加 `Cross-Origin-Opener-Policy` + `Cross-Origin-Embedder-Policy` | ✅ |
| **实跑** | Playwright + `chromium 148`，`Boot('XmlHttpRequest', ...)` | ✅ 见下方输出 |

真实运行输出（`$` 后是命令，`[exit N]` 是退出码）：

```
# kernel booted
$ ls /
bin  boot  etc  home  index.json  tmp  usr
[exit 0]
$ ls /usr/bin | wc -l
28
[exit 0]
$ echo hello | cat
hello
[exit 0]
$ sha1sum /usr/bin/node
696fd8e64faa64fc1f0be66352544c233ab06b6a /usr/bin/node
[exit 0]
```

`ls /usr/bin | wc -l` 这一条同时证明了：dash 分叉子进程、pipe 创建、worker 并发、跨进程调度、exit 状态回收 —— 内核的核心路径是活的。

同时验证出两个**必须修**的现代浏览器兼容问题（见 §2.3）：

```
Atomics.wake    → undefined   （V8 已移除，内核 kernel.ts:2040 仍在用）
SharedArrayBuffer → undefined （无 COOP/COEP 时不可用）
```

---

## 2. Browsix 技术审计

### 2.1 架构（一句话版）

主线程跑 **JS 内核**（进程表、fd 表、pipe、socket、BrowserFS 文件系统）；**每个进程 = 一个 Web Worker**，worker 里跑 `browser-node`（裁剪版 Node 0.12）或 Emscripten 编译出的 asm.js；内核与进程之间通过 `postMessage` + Promise 式的异步系统调用通信（`syscallAsync`），同步系统调用则需要 `SharedArrayBuffer` + `Atomics`。

```
┌─────────────────────────── 浏览器主线程 ───────────────────────────┐
│  xterm.js UI  ──▶  kernel.system() / tty 设备                      │
│                      │                                             │
│                 Browsix Kernel                                     │
│  进程表 · fd 表 · PipeFile · SocketFile · 信号 · 调度(按优先级)     │
│                      │            BrowserFS (XmlHttpRequest 只读    │
│                      │             + InMemory 可写 overlay)         │
└──────────────────────┼─────────────────────────────────────────────┘
        postMessage    │   ▲ MessagePort / (可选) SharedArrayBuffer
     ┌─────────────────┴───┴──────────────────────────────┐
     ▼                 ▼                    ▼             ▼
 ┌────────┐      ┌──────────┐        ┌──────────┐   ┌──────────┐
 │ /bin/sh│      │ /usr/bin/│        │ coreutils│   │ wasm 程序│
 │ dash   │      │ node     │        │ ls cat … │   │ (经 ld.js)│
 │(asm.js)│      │(browser- │        │ (纯 JS)  │   │  ❌ 现坏  │
 │        │      │  node)   │        │          │   │          │
 └────────┘      └──────────┘        └──────────┘   └──────────┘
     Worker           Worker              Worker         Worker
```

关键实现细节（读代码确认）：

- `Kernel.system(cmd)` 只做"拼 argv → spawn → 挂 stdout/stderr 管道"。含 `| > < &` 或 `VAR=x` 时自动套 `['/bin/sh','-c',cmd]`。
- 可执行文件格式由内核在 `Task.fileRead()` 里嗅探：`#!` → 走 shebang（特判 `/usr/bin/env`）；`\0asm` → 插入 `/usr/bin/ld`；其余按 JS 执行（Blob → Worker）。
- `IFile` 接口就 6 个方法（`read/write/stat/llseek/readdir/ref/unref`），**这就是加设备的扩展点**。`Pipe` 用 `readWaiter` 回调实现"读空则挂起"，tty 可以照抄这套语义。
- `BootArgs.ttyParent` 字段存在但**全代码库无人使用** —— tty 是当年没做完的功能。

### 2.2 能力矩阵（✅ 已实测 / ⚠️ 有坑 / ❌ 缺失）

| 能力 | 状态 | 说明 |
|---|---|---|
| 多进程 + fork/exec | ✅ | `sh -c` 分叉正常 |
| 管道 / 重定向 | ✅ | `echo a \| cat` 通过 |
| 信号 (kill/wait) | ✅ | 有实现，`kill` 已接通 |
| 文件系统读写 | ✅ | XHR 只读层 + InMemory 可写 overlay |
| 文件系统持久化 | ⚠️ | 默认内存，刷新即失；需换 IndexedDB 后端 |
| node 程序 | ✅ | browser-node（Node 0.12 的裁剪版），**必须显式 `process.exit()`**，否则挂住 |
| coreutils | ⚠️ | 28 个纯 JS 能跑，但 `cat`/`head` 存在截断与错误信息 bug（§2.4），需重写流式工具 |
| dash 交互 shell | ❌ | 二进制本身能跑，但**没有 tty 喂 stdin** |
| 作业控制 / 前后台 | ❌ | 无 tty→无进程组控制终端 |
| `vim`/`less`/`top` 类全屏程序 | ❌ | 同上，且无 termios/窗口大小 |
| 同步系统调用（wasm 程序） | ❌ | 依赖 `Atomics.wake` + SAB，今天必崩 |
| 网络 socket | ⚠️ | 内核内 socket 模拟 + 有限 HTTP，非真 TCP |
| `systemd` 式 init | ❌ | `src/init` 是空子模块（systemgo 未完成） |
| 持久化用户数据/多用户 | ❌ | 无 |

### 2.3 三个硬缺口（按优先级）

**① 没有 tty/pty —— 项目核心工作量**

`Kernel` 里 stdin 是 `NullFile`，进程只能拿管道。要做交互 shell，需要在 `IFile` 层实现一个 `/dev/tty` 设备：

```typescript
// src/kernel/tty.ts —— 待实现（约 200–300 行）
export class TtyFile implements IFile {
    // 键盘输入缓冲
    private inBufs: Buffer[] = [];
    private readWaiter: (() => void) | null = null;   // 与 Pipe 同构
    // 行规程：规范模式下的行编辑
    private lineBuf = '';
    private termios = { icanon: true, echo: true, isig: true, /* … */ };
    private winSize = { rows: 24, cols: 80 };
    private fgPgrp: number | null = null;   // 作业控制用

    write(buf: Buffer, pos: number, cb) { /* 进程→终端：直接上屏 */ }
    read(buf: Buffer, pos: number, cb) {
        if (this.inBufs.length) return cb(undefined, this.copy(buf, buf.length, pos));
        this.readWaiter = () => { cb(undefined, this.copy(buf, buf.length, pos)); };
    }
    // 由 UI 调用
    input(data: string) { /* 行编辑 / ^C 产生 SIGINT / ^D 产生 EOF */ }
    ioctl(op: number, arg: any) { /* TCGETS / TIOCGWINSZ / TIOCSPGRP */ }
    stat/llseek/readdir/ref/unref ...
}
```

配套改动：
- `kernel.ts` 的 `open()` 里把 `/dev/tty`、`/dev/console` 特判成 `TtyFile`（现在只有 `/dev/null`，照此扩展）；
- `BootArgs.ttyParent` 接上：Boot 时把一个 DOM 元素/term 实例绑到内核，作为 tty 的宿主；
- `system()` 增加"给子进程分配 tty 作为 fd 0/1/2"的模式（现在固定 `NullFile` + 两个 pipe）；
- `ioctl(TIOCGWINSZ)` 要真的返回值，否则 `vim`/`top` 拿不到窗口大小。
- Emscripten 侧 `ioctl 21505/21523` 已在 `dash.js` 里有分支（`stream.tty` 检查），所以设备做对了，老二进制能直接用。

**② `Atomics.wake` 已从 V8 移除**

`kernel.ts:2040`：

```typescript
Atomics.wake(this.heap32, this.waitOff >> 2, 1);   // ❌ Chrome ≥ 71 起 undefined
```

且 `kernel.ts:34` 的兜底 polyfill 是 `Atomics.futexWake`（更早就没了）。修法 3 行：

```diff
- Atomics.wake(this.heap32, this.waitOff >> 2, 1);
+ (Atomics as any).notify(this.heap32, this.waitOff >> 2, 1);
```

这条不修，`/usr/bin/ld`（wasm 程序入口）和一切走 `personality()` 同步通道的程序必然崩 —— 也就是说**未来想换 WASM 用户态，必须先修这里**。

**③ `SharedArrayBuffer` 需要跨源隔离**

必须由服务器发：

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

否则 `SharedArrayBuffer === undefined`（已实测）。注意副作用：一旦开 COEP，页面加载的所有第三方资源（CDN 字体、analytics）都必须带 `Cross-Origin-Resource-Policy` 或 CORS，**部署时要自托管所有资源**。异步路径（dash/coreutils）不需要 SAB，所以 MVP 可以先不开隔离，M4 再开。

### 2.4 上游用户态的实测缺陷（会被用户第一眼看到）

基线跑通后继续压测，发现 `lib/bin/*.js` 这批 2019 年的 coreutils 有真实 bug，**不能直接当交付物**：

| 现象（实测） | 期望 | 根因（读源码定位） |
|---|---|---|
| `cat /usr/bin/sh \| wc -c` → `131072`（文件 752643 字节） | 752643 | `cat.ts` 用 `current.on('readable')` 里只调一次 `current.read()`；数据已缓冲时不会再次触发 `readable`，流提前停摆，恰好停在各 64K 块边界 |
| `cat /不存在` → `cat: undefined` | `cat: /不存在: No such file or directory` | `cat.ts` 里 `log(err.message)`，但 BrowserFS 的 err 是 errno 数字，`.message` 为 `undefined` |
| `head -c 100 /usr/bin/node \| wc -c` → `650` 且伴随 `Hangup` | 100 | `head` 的 early-exit 会关掉管道写端，触发下游/上游 `Hangup`（SIGPIPE 处理不完整），且字节计数与短读处理错误 |
| `ls -l /` 不输出长格式 | 输出权限/大小/时间 | `-l` 未实现（当前只支持名字） |
| `echo $HOME` → 字面 `$HOME` | `/` | `Kernel.system()` 只在含 `\| > < &` 或 `VAR=x` 时才套 `/bin/sh -c`，`$` 不在判定里 |

**结论：流式工具（`cat`/`head`/`tail`/`tee`/`grep` 的读循环与 EOF 语义）必须重写，命令行分派逻辑也要改。** 这批代码单个 100~300 行，重写比修补快。这已计入 M2 工时。

---

## 3. 目标定义：什么叫"跑一个 POSIX 系统"

先把范围钉死，否则会无限膨胀。分四层，每层独立可交付：

| 层 | 目标 | 验收（用户能看到什么） | 优先级 |
|---|---|---|---|
| **L1 演示级** | 命令行执行器 | 网页输入框敲 `ls -l / \| wc -l`，有输出 | ✅ 已达成 |
| **L2 终端级** | 真交互 shell | 敲 `sh` 回车，出现 `# ` 提示符；能 `cd`、`cat` 大文件、`Ctrl-C` 打断、`Ctrl-D` 退出、上下键历史 | **MVP 目标** |
| **L3 可用级** | 可写可存的小系统 | 刷新页面文件还在；能 `vi`（简化版）；能跑 `.wasm` 程序；`ps` 看进程 | v1.0 |
| **L4 平台级** | 可装载应用 | 用户能上传自己的 wasm/JS 程序到"应用商店"并运行；有包管理 | v2.0（可选） |

**建议本规划交付到 L3，L4 只留扩展点。** L4 的关键难点在 ABI 稳定性和安全模型，不是内核能力。

---

## 4. 里程碑与任务分解

工时以"熟悉前端的后端工程师"为单位估算，含自测不含联调。

### M0 基线固化（0.5 人日）— ✅ 已完成

| # | 任务 | 验收 |
|---|---|---|
| 0.1 | 仓库结构：`upstream/`（不 fork，固定 commit）+ `src/`（我们的补丁）+ `web/`（前端）+ `scripts/` | 🔶 目录已建，待转 submodule |
| 0.2 | `scripts/build.mjs`：esbuild 打包内核 + 组装 `fs/` + 生成 `index.json` | ✅ `npm run build` |
| 0.3 | `scripts/serve.mjs`：带 COOP/COEP 的静态服务器 | ✅ `npm run serve` |
| 0.4 | Playwright 回归测试（交互/管道/coreutils） | ✅ `npm run test:all` |

### M1 终端设备（tty）—— ✅ 已完成（实做约 1 个工作日）★核心

| # | 任务 | 验收 |
|---|---|---|
| 1.1 | `src/kernel/tty.ts`：`TtyFile` 实现 `IFile`，含输入队列 + `readWaiter` 挂起 | ✅ |
| 1.2 | 行规程：行缓冲、退格（UTF-8 安全）、`^C`→SIGINT、`^D`→EOF | ✅ `npm test` |
| 1.3 | 内核接线：`/dev/tty` 特判、`systemTty()`、`spawn` 初始 fd | ✅ dash 以交互模式启动 |
| 1.4 | `ioctl`：`TCGETS/TIOCGWINSZ/TIOCGPGRP/TIOCSPGRP` 真实返回（含 dash 二进制补丁） | ✅ 提示符正常出现 |
| 1.5 | 前端：xterm.js 接入，键盘→`tty.input()`，`tty` 输出→`term.write()` | ✅ |
| 1.6 | UTF-8 + ANSI（清屏、光标、颜色）；输出 ONLCR 转换 | ✅ |
| 1.7 | **额外发现并修复**：`wait4` 状态编码、pipe 写等待者、`EPIPE`、`cat`/`head` 重写 | ✅ 见 README |

> M1 实际完成情况：**真终端已跑通**，能敲 `sh`、`cd`、`pwd`、管道、`^C`、退格、
> 退出码正确。原计划的 1.4 需要额外给预编译 dash 打补丁（`scripts/patch-dash.mjs`），
> 这是规划阶段没有预料到的工作量，但比重新编译 dash 便宜得多。

### M2 交互 shell 与作业控制（5~8 人日）

| # | 任务 | 验收 |
|---|---|---|
| 2.1 | `sh` 在 tty 上以交互模式启动（`isatty(0)` 要返回真） | ✅ 已达成 |
| 2.2 | 前台进程组 + `Ctrl-C` 只杀前台 | ✅ 已达成（单进程组近似） |
| 2.3 | `Ctrl-Z` + `fg`/`bg`/`jobs` | 挂起恢复正确 |
| 2.4 | 补齐 coreutils：`cd`(内建)、`pwd`、`env`、`which`、`ps`、`kill`、`date`、`uname`、`sleep`、`seq`、`tr`、`sed`(精简)、`diff` | 30+ 命令 |
| 2.5 | shell 内建历史 / `~` 展开 / 通配符 | `echo ~/*.txt` |
| 2.6 | `ps`：内核导出进程表只读接口 | 列出 pid/ppid/state/cmd |
| 2.7 | **重写流式工具**：`cat`/`head` 已重写；`tail`/`tee`/`grep` 待做 | 🟡 `cat`/`head` ✅，其余待做 |
| 2.8 | 错误信息规范化：errno → 人类可读字符串 | ✅ 构建期注入 strerror |
| 2.9 | 命令分派：`parseCommand()` 识别 `$`/`;`/`~`/通配符后走 `sh -c` | ✅ `echo $HOME` 正确 |

> `grep`/`sort`/`wc` 等已有；新增命令**全部用 TS 写**（编成 browser-node 程序），不要碰 C 工具链 —— 见 §5.5。

### M3 文件系统持久化与导入导出（2~3 人日）

| # | 任务 | 验收 |
|---|---|---|
| 3.1 | 可写层换 BrowserFS `IndexedDB`，带 schema 版本与迁移 | 刷新后文件还在 |
| 3.2 | 拖拽上传 → 写入 `/home/user/` | 拖进去就能 `cat` |
| 3.3 | 下载：把一个路径打包成 zip 导出 | 导出可解压 |
| 3.4 | 配额与错误处理（IndexedDB 写满） | 有明确提示 |
| 3.5 | `mount` 概念：只读系统盘 + 可写用户盘分离，支持"恢复出厂" | 一键重置 |

### M4 WASM 用户态（10~20 人日，高风险，可裁剪）

| # | 任务 | 验收 |
|---|---|---|
| 4.1 | 修 `Atomics.notify`（§2.3 ②）+ 开 COOP/COEP | `ld.js` 能跑起来 |
| 4.2 | 验证 `ld.js` + 一个最小 wasm 程序端到端 | hello wasm 输出 |
| 4.3 | 决策：复活 browsix-emscripten（2016 fork）还是改用现代 Emscripten + syscall shim | 产出技术结论 |
| 4.4 | 编译 busybox-wasm（`ash` + 常用 applet） | 单个 wasm 提供 100+ 命令 |
| 4.5 | （可选）编译 vim/tinycc | 真编辑器 |

> 4.3 是**分叉决策点**：browsix 的 emscripten fork 停在 2016-07（`bpowers/emscripten@_browsix`），依赖 Python 2 + LLVM 3.7，重建成本极高。**更理智的做法是保留老 dash 不动，用现代 Emscripten 只编新程序**，通过 `libc` syscall shim 对接 Browsix 的 syscall 表。这个结论建议在 M4.3 用 1~2 天做个 spike 验证。

### M5 工程化与上线（3~5 人日）

| # | 任务 | 验收 |
|---|---|---|
| 5.1 | CI：esbuild 构建 + Playwright 冒烟 + 产物体积上限 | 红灯即阻断 |
| 5.2 | 产物优化：内核 738KB → gzip 后约 180KB；coreutils 按需加载 | 首屏 < 1s |
| 5.3 | 移动端：软键盘、触摸滚动（xterm.js `fit` addon） | 手机可用 |
| 5.4 | 错误上报 + "系统崩溃"恢复界面（worker 挂死可重启） | 不白屏 |
| 5.5 | 静态部署（任意 CDN/OSS），文档 | 一条命令发布 |

**合计：到 L2（MVP）约 11~17 人日**（M2 因 2.7~2.9 的用户态重写从 5~8 上调到 7~11）；**到 L3 约 26~42 人日；含 M4 的 L3+ 约 36~62 人日。**

---

## 5. 关键技术决策

### 5.1 构建链：**丢掉 gulp，用 esbuild**（已验证）

原仓库 `make` 需要 node 4/8、gulp 3、bower、Polymer 1、browserify、TypeScript 2.4 —— 在 2026 年基本装不起来。实测替代方案：

```bash
esbuild src/kernel/kernel.ts --bundle --format=iife --target=chrome100 \
  --external:webworker-threads --define:RELEASE=false \
  --banner:js="var global=globalThis;" \
  --outfile=fs/boot/kernel.js
```

54ms 出包，738KB。两个必要 flag 的原因：
- `--external:webworker-threads`：这是 Node 端跑内核时才用的可选依赖；
- `--banner:js="var global=globalThis;"`：原 browserify 配置注入了 `global`，esbuild 不会，缺了会 `global is not defined`（**踩过**）。

**建议：不 fork 上游**，用 git submodule 固定 `04f0830`，我们的改动以 patch 目录 + 构建期 apply 的形式组织，方便日后 rebase 或替换。

### 5.2 前端：**xterm.js**，不要用仓库里的 term.js

上游依赖 `term.js`（`github:bpowers/term.js`，仓库早已不可用，且 npm 装它会失败）。用 xterm.js 5.x + `@xterm/addon-fit`，ANSI 解析、UTF-8、resize、链接高亮全部免费，省掉整个 M1.6 的自研工作量。

### 5.3 tty 放在内核还是前端？

**放内核（`IFile` 设备）**。理由：
- 只有在内核里，`read()` 才能"读空挂起"，让 `sh` 以真正的阻塞读等待输入 —— 这是 `isatty` 语义和作业控制的前提；
- 放前端的话，进程侧拿到的仍是 pipe，`isatty(0)` 为假，dash 会退化成非交互模式。

前端的职责收敛为：键盘事件 → `tty.input(data)`，`tty` 的 `onWrite` → `term.write(data)`。

### 5.4 持久化：IndexedDB 作为可写层

`Boot()` 已经支持两种可写层：`InMemory`（默认）或 `LocalStorage`（`useLocalStorage: true`，容量太小、同步阻塞，不合适）。正确做法是绕开 `Boot()` 便利函数，改用 `BootWith(rootFs, cb, args)` 自己拼 `OverlayFS(IndexedDB, XHR)`：

```js
const writable = new (BrowsixFSes()).IndexedDB('/home', { storeName: 'browsix' });
const sys = new (BrowsixFSes()).XmlHttpRequest('index.json', 'fs', true);
const root = new (BrowsixFSes()).OverlayFS(writable, sys);
BootWith(root, cb, { /* … */ });
```

### 5.5 用户态策略：**JS 优先，C 兜底**

- **新命令一律用 TypeScript 写**（`src/bin/*.ts` 的模式已经证明可行：编成 browser-node 程序，带 `#!/usr/bin/env node` 头，内核自动识别）。开发快、调试方便、体积小。
- **只有必须才上 C/wasm**：shell 本身、`vim`、`gcc`、`python` 这类。这些等 M4 决策后再做。
- 老 dash（752KB emterpreter asm.js）虽然是 2016 年的产物，**实测仍可运行**，MVP 阶段直接复用，不要试图重编 —— 把重编风险推到 M4。

### 5.6 部署清单

```
dist/
├── index.html
├── fs/                  # 静态资源，必须与 index.json 同源
│   ├── index.json
│   ├── boot/kernel.js
│   ├── bin/sh
│   └── usr/bin/{node,ls,cat,...,ld,sh}
└── assets/xterm.js, xterm.css
```

服务器必须返回（M4 前只需前两个可选）：

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp      # 开 SAB 才需要
Cache-Control: public, max-age=31536000, immutable   # fs/ 下带哈希的文件
```

注意：**所有资源必须自托管**，不能用第三方 CDN（COEP 下会被拦）。

---

## 6. 风险登记表

| # | 风险 | 概率 | 影响 | 应对 |
|---|---|---|---|---|
| R1 | tty 行规程写不对，交互 shell 卡死/乱序 | 中 | 高 | 先做无行规程的"裸 tty"跑通 `cat`，再叠 icanon；用 Playwright 做回归 |
| R2 | dash 是 emterpreter 版本，性能差（约 asm.js 的 1/5~1/10） | 高 | 中 | MVP 接受；M4 用 busybox-wasm 替换 |
| R3 | 2016 年 Emscripten 工具链无法重建 | 高 | 中 | 不复用旧链；现代 Emscripten + syscall shim（M4.3 spike） |
| R4 | browser-node（Node 0.12）不支持现代 npm 包 | 高 | 中 | 新程序写成无依赖单文件；需要库就手写 |
| R5 | 上游停更，安全/兼容问题只能自理 | 高 | 中 | 内核代码量不大（2.5k 行 TS），已掌握扩展点；做好 fork 准备 |
| R6 | COEP 导致第三方资源全挂 | 中 | 低 | 全自托管；M4 前不开 COEP |
| R7 | `Atomics.notify` 改动后同步路径仍有其他 2016 年 API | 中 | 中 | M4.3 单独 spike，早暴露 |
| R8 | 移动端 iOS Safari 对 SAB/worker 限制更严 | 中 | 中 | 明确"桌面优先"，移动端只保证异步路径 |
| R9 | 范围蔓延（想跑 node/npm/python） | 高 | 高 | 严格按 §3 的 L1–L4 冻结范围 |
| R10 | 上游 coreutils 流式工具在大文件上静默截断（实测 64K 边界） | **已发生** | 高 | 列入 M2.7 重写；回归测试用「字节数必须精确相等」做断言 |

**兜底方案**：如果 M1+M2 做下来发现 tty 与调度耦合太深（比如异步 syscall 无法表达阻塞读），改用以下路线，代价是重写用户态但不重写内核：

- **v86 / JSLinux**：直接在浏览器里模拟 x86，能跑真 Linux，兼容性 100%，但启动镜像几十 MB、性能更差；
- **WebVM (CheerpX)**：商业 x86 虚拟化，兼容性最好，但要授权；
- **container2wasm / wasmOS**：把容器编成 wasm，Linux 内核跑在 wasm 里，成熟度中等。

三者与 Browsix 的取舍很清楚：**Browsix 换来的是轻量（几百 KB）、可复用 Web API、JS 原生互操作；代价是要自己补 POSIX 表面。**

---

## 7. 建议的落地顺序（前两周）

```
第 1 周
  D1  M0 收尾：build/serve/smoke 三条命令跑通，CI 绿灯
  D2  M1.1+M1.3  裸 TtyFile + /dev/tty 接线，cat 能读键盘
  D3  M1.5  xterm.js 联通，打字有回显
  D4  M1.6  ANSI/UTF-8 打通，ls --color 正确
  D5  M1.2  行规程 + ^C/^D，sh 出现提示符  ← 里程碑：L2 达成
第 2 周
  D6  M2.1 isatty 返回真，sh 交互模式稳定
  D7  M2.2 前台进程组 + ^C 只杀前台
  D8  M2.3 ^Z/fg/bg/jobs
  D9  M2.7+M2.8  重写 cat/head/tail 读循环 + errno 文案（字节数断言回归）
  D10 M3.1 IndexedDB 持久化 + M5.1 CI 固化
```

**两周后应能看到：网页里一个真正的终端，敲 `sh` 进 shell，`cd`、`ls`、管道、`Ctrl-C` 都正常，`cat` 大文件字节数精确、报错可读，刷新后文件还在。**

> 注意 M2.4~M2.6、M2.9 和 M3 会溢出到第 3 周，按上表排期两周只能到「L2 达成 + 核心 bug 修完」。

---

## 8. 三个需要你拍板的决策

1. **范围**：做到 L2（两周，能用的终端）就发布，还是一口气冲 L3（含 wasm 和持久化，6~8 周）？
2. **上游策略**：git submodule 固定 + 补丁目录（推荐，改动可控），还是直接 fork 成自己的仓库（自由但要自己维护上游同步）？
3. **用户态路线**：M4 是"复活 2016 emscripten fork 重编 C 工具"还是"现代 Emscripten 编 busybox 走 syscall shim"？—— 建议先花 1 天做 spike 再定，我可以直接把 spike 做出来。

---

## 附：本仓库当前状态（已验证可运行）

```
browsix-posix/
├── upstream/            # plasma-umass/browsix @ 04f0830（当前是普通 clone，M0.2 转 submodule）
├── fs/                  # 已组装好的根文件系统 + index.json ✅
│   ├── bin/sh           # dash (2016 emterpreter 构建，实测可用)
│   ├── usr/bin/{node,ls,cat,echo,grep,wc,sort,sed…,ld,sh}
│   └── boot/kernel.js   # esbuild 打出来的内核 ✅
├── index.html           # 最小冒烟页（Boot + system()）
├── serve.py             # 带 COOP/COEP 的静态服务器 ✅
├── smoke.mjs            # Playwright 冒烟测试 ✅
└── xhrfs-index          # 生成 BrowserFS index.json
```

复现：

```bash
python3 serve.py 8931 &
node smoke.mjs http://127.0.0.1:8931/index.html 'ls /' 'echo hi | cat'
```

---

### 参考资料

- Browsix 仓库：<https://github.com/plasma-umass/browsix>（最后提交 2019-04）
- Browsix 技术报告（PDF）：<https://web.cs.umass.edu/publication/docs/2016/UM-CS-2016-005.pdf>
- npm 包（含预编译内核与用户态）：<https://www.npmjs.com/package/browsix>
- 在线 demo：<https://unix.bpowers.net/>
- Emscripten fork（已停更）：<https://github.com/bpowers/emscripten/tree/_browsix>
- GopherJS fork（Go 支持，已停更）：<https://github.com/bpowers/browsix-gopherjs>
