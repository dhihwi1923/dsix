# 三个街机程序：ttytris / 2048 / cmatrix

> 状态：**能玩**。三个都是原版程序的 wasm 编译产物，跑在 DSIX 的真 tty 上，
> 和 `nano` 共用同一套 ncurses 与终端垫片。

![ttytris 在 DSIX 里](release/games-ttytris.png)

```
$ ttytris
        LEVEL  SCORE   LINES
           1   0000174      0
        ┌────┐            ┌────┐
        │    │  ┌──────┐  │    │
        └────┘  │      │  └────┘
                │ █    │
                │ ██ █ │      ← 硬降预览 *
                └──────┘
```

| 程序 | 版本 | 上游 | 编译后 |
|---|---|---|---|
| `ttytris` | `0af0d5c` | `m-bartlett/ttytris`（要做宽字符字体才方） | 219 KB |
| `2048` | 1.0.3 | `mevdschee/2048.c` | 37 KB |
| `cmatrix` | 2.0 | `abishekvashok/cmatrix` | 221 KB |

## 怎么跑起来的

三行编译，真正的工作量都在终端垫片上：

```
scripts/fetch-games.mjs ──► upstream/games/{ttytris,2048,cmatrix}
                                      │
              wasi-sdk clang ─────────┤
              ncurses 6.4 (nc-build) ─┘
                                      ▼
                ttytris.wasm / 2048.wasm / cmatrix.wasm
                                      ▼
                        wasm-host.js ──► /usr/bin/{ttytris,2048,cmatrix}
```

`scripts/build-games.mjs` 里每个程序就是一条记录（源码、宏、库），`npm run build`
自动调用；没有 `upstream/games` 就整体跳过，新的 checkout 照样能构建。

### 每个程序的坑

**ttytris 的 `usleep()` 不在默认声明里。** wasi-libc 只在 `_GNU_SOURCE` /
`_BSD_SOURCE` 下声明它，所以构建要多一个 `-D_GNU_SOURCE`（顺带 `-std=c11`：
它的表是用枚举下标初始化的）。

**ttytris 的 `q` 退不出去（上游 bug）。** 上游代码是：

```c
case 'q':
    nodelay(stdscr, FALSE);
    animate_game_over();
    getch();
default:;          /* 没有 break：循环继续 */
```

按了 `q` 只放一遍"game over"动画，然后掉进 `default`，游戏**继续**（而且输入变成
阻塞的），玩家只能靠打输或者 `^C` 离开。`vendor/games/ttytris-quit.patch` 把这一段
换成 `return`：退出循环，`main()` 照常 `graphics_clean()` + `engine_clean()`。
`scripts/fetch-games.mjs` 在克隆后自动打这个补丁（幂等）。

**`<ncurses.h>` 根本不存在。** ncurses 的 out-of-tree 构建只产出 `curses.h`，
安装时才额外装一个 `ncurses.h`。cmatrix 这类程序 `#include <ncurses.h>`，
于是构建脚本自己补一个符号链接（`fixHeaders()`）。

**cmatrix 要一份 config.h。** 它用 autotools 生成配置头。与其把 autotools 拖进
构建，不如直接把它真正会测试的那几个宏写死：`vendor/games/cmatrix-config.h`。
里面刻意**不**定义 `HAVE_CONSOLECHARS` / `HAVE_SETFONT` / `USE_TIOCSTI`——那些是
Linux 控制台专用的（换字体、往输入队列塞键），DSIX 里没有对应物，定义了就只会
走 `exec setfont` 然后报错。

**`ttyname()` 是个新的垫片。** wasi-libc 没有 `/dev/tty` 这种可打开的路径。
cmatrix 在 `resize_screen()` 里 `ttyname(0)` 之后再 `open()` 来读窗口大小，
所以 `vendor/wasi-compat/dsix_termios.c` 里加了 `ttyname()` / `ttyname_r()`，
回答 NULL：程序保留它当前的尺寸，而不是崩掉。

**2048 完全不用 ncurses。** 它自己 `tcsetattr` 进 raw 模式、自己喷 ANSI 转义、
自己 `getchar()`。所以它其实是终端垫片的另一份独立验证：ncurses 那条路能跑，
不代表 `ICANON/ECHO` 真的被关掉了，2048 能玩说明是真的。

## 终端行为

这三个程序把 tty 的几种用法都用到了，正好覆盖了之前给 nano 做的那些工作：

| 用法 | 谁在用 | DSIX 里的实现 |
|---|---|---|
| raw 模式（ICANON/ECHO 关） | 三个都用 | `dsix_termios` trap 900 |
| `nodelay()` + 15 ms 帧循环 | ttytris 的整个游戏循环 | ncurses → `select` → `poll_oneoff` |
| `usleep()`（剩余帧时间） | ttytris、cmatrix | `nanosleep` → `poll_oneoff` 的时钟订阅 |
| `clock_gettime(CLOCK_MONOTONIC)` | ttytris 量帧耗时 | WASI `clock_time_get` |
| 窗口大小 | 三个都在启动时读一次 | `dsix_winsize` trap 902 |
| 输出转义序列 | 三个都喷 | tty 原样送到终端，并跟踪 alt-screen 状态 |

### 被 ^C 打死时，屏幕不能留下垃圾

普通退出时程序自己 `endwin()`，一切干净。但 `^C` 打死 cmatrix 时它来不及
`rmcup`（离开备用屏幕），shell 的提示符就会画在一个用户看不见的备用屏幕上，
或者接在游戏最后一格后面。

修法在 `Tty`：输出流里扫 `\x1b[?1049h/l`（还有 `?1047`、`?47`）记住"当前在不在
备用屏幕"，进程非正常退出时走 `abandonRaw()`——恢复 line discipline、离开备用
屏幕、复位 SGR、显示光标、补一个换行，然后 shell 再画提示符。

`test/games.mjs` 里的"^C 能打断正在跑的游戏"就是这个的回归测试。

## 玩法

| 程序 | 按键 | 退出 |
|---|---|---|
| `ttytris` | 方向键移动 / `↓` 软降 / `↑` 硬降、`s` `d` 旋转、`r` 暂存 | `q` |
| `2048` | 方向键或 `wasd`/`hjkl`、`r` 重开 | `q` 然后 `y` |
| `cmatrix` | `a` 异步、`b`/`B` 加粗、`-r` 彩虹、`-M 文字` | `q` 或 `^C` |

`2048 bluered` 换配色，`cmatrix -C green` 换颜色，`cmatrix -h` 看全部选项。

## 限制（诚实版）

- **窗口大小变了要重进。** SIGWINCH 到不了 wasm 进程（ttytris 的源码里也写着
  `TODO: Handle SIGWINCH`），所以拖动浏览器窗口后棋盘边框会错位。退出重进即可。
- **ttytris 的方块是"1 字符宽 × 1 行高"**，上游 README 自己就说要用宽字符字体才
  显方。DSIX 的等宽字体是 8×16，所以方块偏竖长——这是程序本身的画法，不是渲染错了。
- **框线看起来是虚的。** 终端字体里 `│` 没有画满整个行高，所以 ncurses 画的边框
  在小字号下像虚线（nano 的边框同理）。这是字体问题，不是内核问题。
- **备用屏幕的恢复是"补一下"，不是"重画"。** `abandonRaw()` 让提示符回到干净的
  位置，但如果程序死的时候正在擦屏幕中间，屏幕上可能留半帧残影——真终端也一样。
- **`ttyname()` 返回 NULL**，所以 cmatrix 的 `resize_screen()` 永远是空操作。

## 测试

```
node scripts/test-all.mjs games --jobs 1     # 25 项，约 11 秒
```

覆盖：三个程序真的起来并画出界面、raw 模式下 `icanon/echo` 确实关了、按键有反应
（ttytris 用"硬降加分"当观测点，因为它把方块画成带底色的空格，光看文字看不出来）、
`q`/`^C` 都能退出、退出后终端回到 cooked、中文输入框发送后焦点回到终端、没有页面异常。

## 重建

```
node scripts/fetch-games.mjs     # 下载/克隆到 upstream/games（不入库，自动打补丁）
node scripts/build-games.mjs     # 只重编这三个
npm run build                    # 完整构建（会自动带上它们）
```

`fetch-games.mjs` 的 commit 是钉死的；GitHub 在这台机器上直连不通，默认走
`GITHUB_MIRROR`（一个给 git smart-http 用的镜像），可以用环境变量覆盖成直连。
