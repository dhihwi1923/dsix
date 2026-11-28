# 三个街机程序：tint / 2048 / cmatrix

> 状态：**能玩**。三个都是原版程序的 wasm 编译产物，跑在 DSIX 的真 tty 上，
> 和 `nano` 共用同一套 ncurses 与终端垫片。

![tint 在 DSIX 里](release/games-tint.png)

```
$ tint
Choose a level to start [1-9]: 1
  Your level: 1                    ┌──────────────┐
  Full lines: 0                    │  STATISTICS  │
  Score  0                         └──────────────┘
  H E L P          <>  <>              -        0
  p: Pause         <>  <>              -        1
  j: Left          <>  <>              -        0
  q: Quit
```

| 程序 | 版本 | 上游 | 编译后 |
|---|---|---|---|
| `tint` | 0.07 | Debian 源码包（上游没有 git） | 223 KB |
| `2048` | 1.0.3 | `mevdschee/2048.c` | 37 KB |
| `cmatrix` | 2.0 | `abishekvashok/cmatrix` | 221 KB |

## 怎么跑起来的

三个都是"一条命令编出来"的东西——真正的工作量不在它们身上，而在终端垫片：

```
scripts/fetch-games.mjs ──► upstream/games/{tint-0.07,2048,cmatrix}
                                      │
              wasi-sdk clang ─────────┤
              ncurses 6.4 (nc-build) ─┘
                                      ▼
                     tint.wasm / 2048.wasm / cmatrix.wasm
                                      ▼
                        wasm-host.js ──► /usr/bin/{tint,2048,cmatrix}
```

`scripts/build-games.mjs` 里每个程序就是一条记录（源码、宏、库），`npm run build`
自动调用；没有 `upstream/games` 就整体跳过，新的 checkout 照样能构建。

### 三个原版程序各自的坑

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
回答 NULL：程序保留它当前的尺寸，而不是崩掉。代价后面"限制"里写。

**`/var/games` 必须在镜像里。** tint 把最高分表写到 `/var/games/tint.scores`，
文件不存在会先创建（`createscores()`），但目录不存在就直接
`Error creating ...` 然后 `exit(1)`。`scripts/build.mjs` 因此建了 `/var/games`。

**2048 完全不用 ncurses。** 它自己 `tcsetattr` 进 raw 模式、自己喷 ANSI 转义、
自己 `getchar()`。所以它其实是终端垫片的另一份独立验证：ncurses 那条路能跑，
不代表 `ICANON/ECHO` 真的被关掉了，2048 能玩说明是真的。

## 终端行为

这三个程序把 tty 的几种用法都用到了，正好覆盖了之前给 nano 做的那些工作：

| 用法 | 谁在用 | DSIX 里的实现 |
|---|---|---|
| raw 模式（ICANON/ECHO 关） | 三个都用 | `dsix_termios` trap 900 |
| `timeout(ms)` / `nodelay` | tint 的下落计时、cmatrix 的帧循环 | ncurses → `select` → `poll_oneoff` 的时钟订阅 |
| `gettimeofday` | tint 算剩余时间 | WASI `clock_time_get` |
| 窗口大小 | cmatrix 铺满屏幕 | `dsix_winsize` trap 902 |
| `getpwuid()` | tint 拿默认玩家名 | `dsix_pwd.c` |
| 输出转义序列 | 三个都喷 | tty 原样送到终端，并跟踪 alt-screen 状态 |

### 被 ^C 打死时，屏幕不能留下垃圾

普通退出时程序自己 `endwin()`，一切干净。但 `^C` 打死 cmatrix 时它来不及
`rmcup`（离开备用屏幕），shell 的提示符就会画在一个用户看不见的备用屏幕上，
或者接在游戏最后一格后面。

修法在 `Tty`：输出流里扫 `\x1b[?1049h/l`（还有 `?1047`、`?47`）记住"当前在不在
备用屏幕"，进程非正常退出时走 `abandonRaw()`——恢复 line discipline、离开备用
屏幕、复位 SGR、显示光标、补一个换行，然后 shell 再画提示符。

```
修之前：$ cmatrix ⏎ ^C → 提示符粘在矩阵雨的最后一格后面，或者干脆不见了
修之后：$ cmatrix ⏎ ^C → 回到进入游戏前的屏幕，新起一行给提示符
```

`test/games.mjs` 里的"^C 能打断正在跑的游戏"就是这个的回归测试。

## 玩法

| 程序 | 按键 | 退出 |
|---|---|---|
| `tint` | `j`/`l` 左右、`k` 旋转、`Space` 直落、`a` 加速、`p` 暂停 | `q` |
| `2048` | 方向键或 `wasd`/`hjkl`、`r` 重开 | `q` 然后 `y` |
| `cmatrix` | `a` 异步、`b`/`B` 加粗、`-r` 彩虹、`-M 文字` | `q` 或 `^C` |

`tint -l 5` 直接从 5 级开始，`tint -b '#'` 换方块字符，`cmatrix -C green` 换颜色。
每个程序都支持 `-h`。

## 限制（诚实版）

- **窗口大小变了要重进。** SIGWINCH 到不了 wasm 进程，所以拖动浏览器窗口后
  cmatrix 还是原来的宽度，tint 的边框会错位。退出重进即可（`nano` 也是这个限制）。
- **备用屏幕的恢复是"补一下"，不是"重画"。** `abandonRaw()` 让提示符回到干净的
  位置，但如果程序死的时候正在擦屏幕中间，屏幕上可能留半帧残影——真终端也一样。
- **`ttyname()` 返回 NULL**，所以 cmatrix 的 `resize_screen()` 永远是空操作。
- **高分表和其他写入一样会被持久化**（IndexedDB + localStorage 镜像），刷新页面
  还在，清空浏览器存储就没了。恢复是异步的：刚刷新的那一瞬间文件可能还没到位。

## 测试

```
node scripts/test-all.mjs games --jobs 1     # 25 项，约 9 秒
```

覆盖：三个程序真的起来并画出界面、raw 模式下 `icanon/echo` 确实关了、按键有反应、
`q`/`^C` 都能退出、退出后终端回到 cooked、`/var/games` 存在、没有页面异常。

## 重建

```
node scripts/fetch-games.mjs     # 下载/克隆到 upstream/games（不入库）
node scripts/build-games.mjs     # 只重编这三个
npm run build                    # 完整构建（会自动带上它们）
```

`fetch-games.mjs` 的 commit 是钉死的；GitHub 在这台机器上直连不通，默认走
`GITHUB_MIRROR`（一个给 git smart-http 用的镜像），可以用环境变量覆盖成直连。
