# 移植 nano：规划

> 状态：**只有规划，没有动手**。本文所有「缺什么」都是在这棵树上实测的，不是猜的。

目标：`nano` 成为 DSIX 里第一个**真正的 curses 程序**——不是 JS 模拟的全屏编辑器，
而是编译成 wasm、跑在 worker 里、通过 tty 与 xterm 对话的原版 nano。

非目标：`vim`（它要的 syscall 面比 nano 大一圈）、语法高亮的完整上游 nanorc、
中文输入法在 nano 内联（现在走「中」输入框粘贴，够用）。

---

## 1. 现状：有什么，缺什么

### 已经有

| 能力 | 位置 | 对 nano 的意义 |
|---|---|---|
| 每进程一个 Worker + 同步 syscall | `src/runtime/wasm-host.js` | read(2) 阻塞可用，全屏程序的基本盘 |
| tty 真设备（icanon/echo/isig、^C、^Z、窗口大小） | `src/kernel/tty.ts` | 行规程是真的，不是前端假装的 |
| 控制面 `/proc/tty/{icanon,echo,isig,size,reset}` | `src/kernel/procfs.ts` | JS 版 `vi` 就是靠这个进 raw 的 |
| `ioctl(TCGETS/TCSETS/TIOCGWINSZ)` | `src/kernel/kernel.ts:1878` | 但**只服务 JS/emscripten 路径**，wasm 进程到不了 |
| resize → `SIGWINCH` | `kernel.ts:2424` | 发给了前台 pid，但 wasm 进程收不到信号 |
| wasm 工具链（wasi-sdk 34 / clang 23） | `scripts/build-wasm.mjs` | 和 13 个 C 工具、MicroPython 同一条流水线 |
| `isatty(0)` 返回真 | `wasm-host.js:166`：`fd_fdstat_get` 对 fd<3 报字符设备 | nano 不会在启动时就喊 "not a terminal" |
| `wcwidth` 可用 | `libc.a` 里有 `wcwidth.c.obj`（CJK 占两列） | 中文排版靠它 |

### 缺（实测，逐条有出处）

| 缺口 | 证据 | 影响 |
|---|---|---|
| **没有 `termios.h`** | `share/wasi-sysroot/include/wasm32-wasip1/` 里没有，只有 `sys/ttydefaults.h` | ncurses/nano 的第一步 `#include <termios.h>` 就过不去 |
| **`sys/ioctl.h` 只有 `FIONREAD`/`FIONBIO`** | WASI 分支只 include `__header_sys_ioctl.h`，那里一共 3 个声明；`ioctl` 的实现返回 ENOTTY | `TIOCGWINSZ`、`struct winsize` 都不存在，拿不到行列 |
| **WASI 没有 ioctl** | WASI preview1 规范里就没有 | 只能靠 DSIX 私有 trap 补 |
| **收不到 SIGWINCH** | `signal()` 对 wasm 任务只处理 SIGINT（`pendingSigint`） | 改窗口大小后 nano 不知道，画面错位 |
| **没有 terminfo** | 没有 `ncurses` 包，`/usr/share/terminfo` 也没有 | 真 ncurses 要么带 fallback 表，要么自带数据库 |
| **`TCSETS` 是空实现** | `kernel.ts:1897` 注释写着「keep the fixed defaults dash cares about」 | 就算 C 程序走到 kernel.ioctl，也设不了 raw |

一句话：**nano 需要的那层「终端控制」，现在只有 JS 用户态有（`/proc/tty/*`），
wasm 用户态没有。** 这是整件事的核心工作量，不是 nano 本身。

---

## 2. 三条路

| | A. 真 nano + 真 ncurses | B. 真 nano + 自写 mini-curses | C. JS 重写一个 nano |
|---|---|---|---|
| 是什么 | 交叉编译 ncurses 6.5 + nano 8.x | nano 源码不动，只提供 ~30 个 curses 函数 | 照 `vi.js` 的路子写 ~1000 行 JS |
| 保真度 | 最高（键位、帮助、nanorc 都原样） | 高（nano 的源码和逻辑原样，只差显示层） | 低（只是长得像） |
| 主要风险 | ncurses 交叉编译（terminfo、configure 自检） | 30 个函数的语义要对（`doupdate` 的差分、滚动、颜色） | 无技术风险，但「不是移植」 |
| 体积 | binary ~250 KB + terminfo ~40 KB | binary ~250 KB + mini-curses ~20 KB | ~40 KB |
| 工期 | 8–10 天 | 6–8 天 | 3–4 天 |

**推荐 A 为主、B 为退路**：先花 2 天试 ncurses，成不成都有明确信号（链接错误是显式的）；
不成再切 B——B 的工作量集中在 mini-curses，而它能同时喂给以后的 `less`/`vim`。
C 不做，除非 A、B 都翻车：这个项目的卖点就是「真的在跑 C 程序」，再写一个 JS 编辑器没有意义。

无论走哪条，**P1 的 termios 垫片都要做**，它是三条路的公共地基。

---

## 3. 分阶段

工期按 6 小时/天。每阶段都有「放弃条件」，避免陷进一个坑里出不来。

### P0 · 探针（0.5 天）

不碰 nano，先证明「wasm 程序能不能控制这个终端」。

- `src/c/probe-tty.c`：用 `/proc/tty/icanon` 进 raw、读 `/proc/tty/size`、
  写 alt screen（`\x1b[?1049h`）、画一个框、解方向键、退出时 `reset`。
- 用 `wasi-sdk` 编，塞进 `dist/fs/usr/bin`，在页面上跑。

**验收**：方向键能移动光标，`^C` 不炸，退出后终端恢复正常。
**产出**：一份真实的「wasm 侧缺哪些符号」清单（现在只是推断）。

### P1 · termios / ioctl 垫片（1 天）

这是全项目复用价值最高的一块。

新增：

```
vendor/wasi-compat/include/termios.h        # struct termios、TCGETS/TCSETS、ICANON/ECHO/ISIG、VMIN/VTIME
vendor/wasi-compat/include/sys/ioctl.h      # TIOCGWINSZ、struct winsize
vendor/wasi-compat/dsix_termios.c           # tcgetattr/tcsetattr/cfmakeraw/isatty/ioctl(~200 行)
```

内核新增两个 trap（和现有 900/901 一个风格）：

| trap | 参数 | 返回 |
|---|---|---|
| 902 `dsix_winsize` | ptr | 写 `{rows, cols}` 两个 u16 |
| 903 `dsix_termios` | op, ptr | op=0 读、op=1 写；结构体就是 c_lflag 一个 u32（够 nano 用） |

顺带修一个真 bug：`kernel.ts` 的 `TCSETS` 目前忽略入参，改成按 ICANON/ECHO/ISIG 位
真的调 `tty.setModes()`——JS 工具也能因此获得真正的 termios。

**验收**：`probe-tty.c` 不再碰 `/proc`，全是标准 `tcgetattr/tcsetattr/ioctl`，
行为与 P0 版本一致。
**放弃条件**：无。这块没有不确定性。

### P2 · ncurses（3 天，时间盒 2 天到「能 link」）

```sh
./configure --host=wasm32-wasip1 \
  --without-shared --without-cxx --without-cxx-binding --without-ada \
  --disable-db-install --with-fallbacks=ansi,vt100,xterm,linux \
  --disable-home-terminfo --enable-widec
```

坑按经验排好序：

1. **terminfo**：`--with-fallbacks` 会调 `tic` 生成 `.c`，交叉编译时 tic 必须是构建机原生的
   （`BUILD_CC=cc`），否则 configure 中途挂。
2. **configure 自检**：大量 `AC_RUN_IFELSE` 在交叉编译下会猜错，要预设 `cf_cv_*`。
   先按「猜错就改」推进，把每个变量记在 `vendor/ncurses/cross.mk` 里。
3. **链接期符号**：`fork`/`exec`/`setitimer` 之类 ncurses 只在特定功能里用，
   用 `--disable-*` 关掉，别硬补。

**验收**：`ncurses-smoke.c`（画框 + `wgetch` + 颜色）能跑，`nm` 出来的未定义符号清零。
**放弃条件**：第 2 天结束还 link 不过，直接切 P2′，不再投时间。

### P2′ · mini-curses（2–3 天，仅在 P2 失败时）

`vendor/minicurses/minicurses.c`，只实现 nano 真正调用的那部分：

- 屏幕模型：`WINDOW` = `{rows, cols, cell[]}`，`cell = {ch, attr}`
- 输出：整屏与上一帧做差分，只发变化的格子（不做差分就是每次按键刷 2 KB，会闪）
- 输入：`wgetch` 解 `ESC [ A/B/C/D`、`ESC O P..S`、UTF-8 多字节、`timeout()` 语义
- 颜色：`start_color/init_pair/wattron(COLOR_PAIR)` → 8 色 ANSI
- 其余：`initscr/endwin/cbreak/noecho/keypad/curs_set/wmove/waddch/wclrtoeol/wrefresh/
  wnoutrefresh/doupdate/winsdelln/wscrl/scrollok/has_colors/use_default_colors/set_escdelay`

符号表不靠猜：`nm -u nano.o` 反推，缺一个补一个。

**验收**：同 P2 的 smoke 程序跑通。
**代价**：不是真 ncurses，将来 `vim` 还得再来一次；但 mini-curses 本身能复用。

### P3 · nano 本体（2 天）

```sh
./configure --host=wasm32-wasip1 \
  --disable-nls --disable-browser --disable-libmagic \
  --enable-utf8 --disable-color      # 颜色跑通后再打开
```

- 文件：`/usr/bin/nano` + `/usr/bin/pico`（nano 的别名）、`/etc/nanorc`（精简）、
  可选 `/usr/share/nano/*.nanorc`（语法高亮，+200 KB，先不做）
- 环境：`EDITOR=nano`、`VISUAL=nano`；`help` 输出里加一行
- sandbox 模式（无 SAB）：和 MicroPython 一样，直接报「需要完整体验」而不是挂死

**验收**：`nano /tmp/a.txt` → 打字 → `^O` 保存 → `^X` 退出 → `cat` 内容对。

### P4 · 集成与测试（1 天）

- `scripts/build-nano.mjs`（照 `build-micropython.mjs` 的骨架：`--no-pack`、strip、wrap）
- `scripts/build-wasm.mjs` 的 `knownImports` 补新 trap
- `scripts/fetch-nano.mjs`（和 `fetch-micropython.mjs` 一样走镜像、pin tag、打 patch）
- `test/nano.mjs`，≥20 项：

```
打开/保存/另存为、方向键与 Home/End、^K 剪切 + ^U 粘贴、^W 搜索、^G 帮助页、
^C 显示光标位置、^X 未保存时询问、退出后 stty 状态恢复（icanon/echo 真的回来了）、
中文（多字节）输入与删除、1000 行文件滚动、resize 后重绘、只读文件、不存在的路径
```

- `docs/TOOLS.md`、README 工具表、`neofetch` 里加 `Editor: nano 8.x`

### P5 · 打磨（1 天）

截图（`release/nano.png`）、`tour` 里加一步、`docs/MICROPYTHON.md` 那一套状态文档照抄一份
`docs/NANO.md`（即本文的「已实现」版）。

---

## 4. 风险

| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| ncurses 交叉编译卡死 | 中 | 高 | 时间盒 2 天，切 P2′ |
| terminfo 选错终端类型 | 中 | 中 | `TERM=xterm-256color` + fallbacks 里含 xterm |
| 收不到 SIGWINCH → 改窗口后花屏 | 高 | 中 | shim 在 `getch` 超时时轮询尺寸，变了就返回 `KEY_RESIZE`（ncurses 认这个键） |
| 宽字符宽度错（中文占 1 列） | 中 | 中 | wasi-libc 有 `wcwidth`；nano 用 `wcwidth` 排版，先单独验一行中文 |
| wasm32 4 GB 上限 | 低 | 低 | nano 把整个文件读进内存，>200 MB 会炸；文档写明 |
| `^Z` 在 nano 里不挂起 | 高 | 低 | raw 模式关掉 isig 就是普通字节；文档写「用 ^X 退出」 |

---

## 5. 预算

| 项 | 大小 |
|---|---|
| nano (wasm, stripped) | ~250 KB |
| ncurses (静态链进去) | ~200 KB |
| terminfo fallbacks | ~40 KB |
| **合计** | **~0.5 MB**，`fs.data` 从 9.5 MB → 10 MB |

相对现在 10.7 MB 的 `toy.zip`，还在 50 MB 限内，没有压力。

---

## 6. 不做

- `vim` / `neovim`：要 `fork`、`ioctl` 全家桶、更多信号，nano 之后再说
- 语法高亮的完整 upstream nanorc 集（先 `/etc/nanorc` 一页）
- nano 内联中文输入法（「中」输入框粘贴已经能用，真机再谈）
- 鼠标支持（`--enable-mouse` 要 xterm 的 SGR 鼠标协议，tty 侧没做）
- 把 ncurses 做成系统库给别的程序用（先静态链进 nano，稳定后再抽）

---

## 7. 如果只想知道「多久」

- 顺利（ncurses 一次过）：**8 天**
- 不顺（切 mini-curses）：**9 天**
- 只做 P0+P1（终端控制打通，不做编辑器）：**1.5 天**，而且这部分以后 `vim`/`less` 都能用

建议先批 P0+P1：它把「wasm 程序能不能控制终端」这个不确定性一次性消掉，
后面无论做 nano 还是别的全屏程序，都站在同一条地基上。
