# 两个街机程序：2048 / cmatrix

> 状态：**能玩**，但**不再是 base 镜像的一部分**：它们被打成 `dist/pkg/2048_1.0.3.dpk`
> 和 `cmatrix_2.0.dpk`，用 `dsixpm install` 装（见 [PACKAGES.md](PACKAGES.md)）。
> 两个都是原版程序编成 wasm32-wasip1，和 `nano` 共用同一份 ncurses
> 与同一套终端垫片。俄罗斯方块统一放在 bsd-games 那组里（`tetris`，见
> [BSDGAMES.md](BSDGAMES.md)）——`ttytris` 和 `tt` 已经删掉了。

![cmatrix 在 DSIX 里](release/games-cmatrix.png)

| 程序 | 版本 | 上游 | 编译后 |
|---|---|---|---|
| `2048` | 1.0.3 | `mevdschee/2048.c` | 37 KB |
| `cmatrix` | 2.0 | `abishekvashok/cmatrix` | 221 KB |

```
$ 2048            # 方向键或 wasd，q 然后再按 y 退出
$ cmatrix         # 矩阵雨，q 或 ^C 退出
```

## 怎么跑起来的

```
scripts/fetch-games.mjs ──► upstream/games/{2048,cmatrix}
                                      │
              wasi-sdk clang ─────────┤
              ncurses 6.4 (nc-build) ─┘
                                      ▼
                     2048.wasm / cmatrix.wasm
                                      ▼
                        wasm-host.js ──► /usr/bin/{2048,cmatrix}
```

`scripts/build-games.mjs` 里每个程序就是一条记录（源码、宏、库），`npm run build`
自动调用；没有 `upstream/games` 就整体跳过，新的 checkout 照样能构建。

### 各自的坑

**`<ncurses.h>` 不存在。** ncurses 的 out-of-tree 构建只产出 `curses.h`，
安装时才额外装一个 `ncurses.h`。cmatrix 这类程序 `#include <ncurses.h>`，
于是构建脚本自己补一个符号链接（`fixHeaders()`）。

**cmatrix 要一份 config.h。** 它用 autotools 生成配置头。与其把 autotools 拖进
构建，不如直接把它真正会测试的那几个宏写死：`vendor/games/cmatrix-config.h`。
里面刻意**不**定义 `HAVE_CONSOLECHARS` / `HAVE_SETFONT` / `USE_TIOCSTI`——那些是
Linux 控制台专用的（换字体、往输入队列塞键），DSIX 里没有对应物，定义了就只会
走 `exec setfont` 然后报错。

**`ttyname()` 是个垫片。** wasi-libc 没有 `/dev/tty` 这种可打开的路径。
cmatrix 在 `resize_screen()` 里 `ttyname(0)` 之后再 `open()` 来读窗口大小，
所以 `vendor/wasi-compat/dsix_termios.c` 里加了 `ttyname()` / `ttyname_r()`，
回答 NULL：程序保留它当前的尺寸，而不是崩掉。

**2048 完全不用 ncurses。** 它自己 `tcsetattr` 进 raw 模式、自己喷 ANSI 转义、
自己 `getchar()`。所以它其实是终端垫片的另一份独立验证：ncurses 那条路能跑，
不代表 `ICANON/ECHO` 真的被关掉了，2048 能玩说明是真的。

## 终端行为

| 用法 | 谁在用 | DSIX 里的实现 |
|---|---|---|
| raw 模式（ICANON/ECHO 关） | 两个都用 | `dsix_termios` trap 900 |
| `timeout(ms)` / `nodelay` | cmatrix 的帧循环 | ncurses → `select` → `poll_oneoff` |
| `usleep()` | cmatrix | `nanosleep` → `poll_oneoff` 的时钟订阅 |
| 窗口大小 | cmatrix 铺满屏幕 | `dsix_winsize` trap 902 |
| 输出转义序列 | 两个都喷 | tty 原样送到终端，并跟踪 alt-screen 状态 |

### 被 ^C 打死时，屏幕不能留下垃圾

普通退出时程序自己 `endwin()`，一切干净。但 `^C` 打死 cmatrix 时它来不及
`rmcup`（离开备用屏幕），shell 的提示符就会画在一个用户看不见的备用屏幕上，
或者接在游戏最后一格后面。修法在 `Tty`：输出流里扫 `\x1b[?1049h/l` 记住"当前在不在
备用屏幕"，进程非正常退出时走 `abandonRaw()`——恢复 line discipline、离开备用
屏幕、复位 SGR、显示光标、补一个换行，然后 shell 再画提示符。

## 小窗口

800×600 的浏览器原来只给终端 70×22，`tetris`（要 40×23）启动就退出，看着像
"键盘没反应"——其实是程序压根没跑。现在小窗口（`<900` 宽或 `<640` 高）会自动进
紧凑模式：字体 14px → 12px、工具栏 34px → 26px、文件树默认收起，同样窗口变成
82×27。`2048` 和 `cmatrix` 不挑尺寸，但也一起受益。

## 测试

```
node scripts/test-all.mjs games --jobs 1
```

覆盖：两个程序真的起来并画出界面、raw 模式下 `icanon/echo` 确实关了、按键有反应、
`q`/`^C` 都能退出、退出后终端回到 cooked、中文输入框发送后焦点回到终端、没有页面异常。

## 重建

```
node scripts/fetch-games.mjs     # 下载到 upstream/games（不入库）
node scripts/build-games.mjs     # 只重编这两个
npm run build                    # 完整构建（会自动带上它们）
```

`fetch-games.mjs` 的 commit 是钉死的；GitHub 在这台机器上直连不通，默认走
`GITHUB_MIRROR`（一个给 git smart-http 用的镜像），可以用环境变量覆盖成直连。
