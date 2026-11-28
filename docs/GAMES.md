# 四个街机程序：ttytris / tt / 2048 / cmatrix

> **状态：能玩。** 四个程序都装进镜像了。中间它们被隐藏过一阵，因为真实键盘上
> 三个俄罗斯方块「没反应」——后来查清是**窗口太小**：800×600 的浏览器只给终端
> 70×22，而 `tetris` 要求 40×23，启动就打印 "the screen is too small" 退出，
> 之后的上下键自然落到 shell 的历史里。现在小窗口会自动进紧凑模式，见最后一节。

| 程序 | 版本 | 上游 | 编译后 |
|---|---|---|---|
| `ttytris` | `0af0d5c` | `m-bartlett/ttytris` | 219 KB |
| `tt` | 15.1 | Mike Taylor, 1989（`vendor/src/tt-15.1.tar.gz`） | 227 KB |
| `2048` | 1.0.3 | `mevdschee/2048.c` | 37 KB |
| `cmatrix` | 2.0 | `abishekvashok/cmatrix` | 221 KB |

```
node scripts/fetch-games.mjs     # 取源码（ttytris/2048/cmatrix 走 git，tt 用仓库里的 tarball）
node scripts/build-games.mjs     # 只重编这四个，装进 dist/fs/usr/bin（不管 INSTALL_GAMES）
npm run build                    # 完整构建；要装游戏就把 INSTALL_GAMES 改成 true
node scripts/test-all.mjs games  # 没装就 SKIP，装了就跑 33 项
```

## 各个程序的坑

**ttytris 的 `q` 上游退不出去。** 上游是 `nodelay(FALSE); animate_game_over(); getch();`
然后**掉进 `default`** 继续循环——按 `q` 只放一遍动画，游戏还在。`vendor/games/ttytris-quit.patch`
把它换成 `return`。

**tt 的 `q` 也不直接退。** 它的流程是：`q` → 存高分 → 打印 "Score ranks #N" →
问 "Again?" → 再按 `q`/`n` 才退出。这是原程序的行为，保留了。

**tt 的按键不是方向键。** `,` 左、`/` 右、`.` 旋转、空格直落、`s` 暂停、`q` 退出，
屏幕上写着。上手按方向键会觉得"没反应"，其实程序本来就不收方向键。

**tt 是 1989 年的 C。** 函数原型缺失（`draw_raw`、`ghost_height`），`usleep()` 声明成
`void usleep()`，和 wasi-libc 的 `int usleep(unsigned)` 对不上。`-std=gnu89` 让隐式声明
通过，`vendor/games/tt-dsix.patch` 补上三个原型。

**tt 把 termcap 的 `so`/`se` 直接塞给 curses 打印。** SunOS 的 curses 会把 ESC 原样
送出去，ncurses 的 `waddch()` 会把控制字符变成 `^[`——标题就变成
`^[[7mTETRIS FOR TERMINALS^[[27m`。补丁改成 `attron(A_STANDOUT)`（上游注释里提到的
SYSV 移植版就是这么干的）。

**tt 的高分表要写文件。** 路径从 `/home/mike/lib/ttscores` 改成 `/var/games/tt.scores`，
锁文件同理。

**`open(path, O_CREAT|O_EXCL)` 在 wasi-libc 上直接 EINVAL。** tt 用这个组合做锁文件。
实测（`O_RDONLY` 是 0）：

| 参数 | 结果 |
|---|---|
| `O_CREAT` | EINVAL |
| `O_CREAT\|O_EXCL` | EINVAL |
| `O_EXCL` | EINVAL（POSIX 也说未定义） |
| `O_CREAT\|O_EXCL\|O_WRONLY` | 成功 |
| `O_CREAT\|O_EXCL\|O_RDWR` | 成功 |

wasi-libc 不接受"没有访问模式的创建"。补丁把锁文件的 open 改成带 `O_WRONLY`——锁文件
只会被创建和关闭，不影响语义。`fs.open('wx')` 本身（kernel + BrowserFS）是好的。

**`umask()` WASI 没有。** `vendor/wasi-compat/include/sys/stat.h` + `dsix_misc.c`
补了一个返回 0 的桩（DSIX 没有权限位）。

**`<ncurses.h>` 不存在**：ncurses 的 out-of-tree 构建只产出 `curses.h`，构建脚本补一个
符号链接。**cmatrix 要 config.h**：`vendor/games/cmatrix-config.h` 手写了它真正测试的
那几个宏（故意不定义 `HAVE_CONSOLECHARS`/`HAVE_SETFONT`/`USE_TIOCSTI`，那些会去 exec
不存在的 Linux 控制台工具）。**`ttyname()` 返回 NULL**：没有 `/dev/tty` 可命名，
cmatrix 的 `resize_screen()` 就保留当前尺寸。

## 终端行为

| 用法 | 谁在用 | DSIX 里的实现 |
|---|---|---|
| raw 模式（ICANON/ECHO 关） | 四个都用 | `dsix_termios` trap 900 |
| `nodelay()` + 15 ms 帧循环 | ttytris | ncurses → `select` → `poll_oneoff` |
| `timeout(ms)` + `getch()` | （tt 用自己的 `select`） | 同上 |
| 阻塞 `read(2)` | tt 的 `get_key()`、2048 | `fd_read` |
| `usleep()` | ttytris、cmatrix | `nanosleep` → `poll_oneoff` 时钟订阅 |
| `clock_gettime(CLOCK_MONOTONIC)` | ttytris | WASI `clock_time_get` |
| `tgetent`/`tgetstr`（termcap） | tt | ncurses 的 termcap 兼容层 |
| 窗口大小 | 四个都在启动时读一次 | `dsix_winsize` trap 902 |

### 被 ^C 打死时，屏幕不能留下垃圾

程序自己 `endwin()` 时一切干净；但 `^C` 打死全屏程序时它来不及 `rmcup`，shell 提示符
会画在用户看不见的备用屏幕上，或者接在游戏最后一格后面。`Tty` 会扫输出流里的
`\x1b[?1049h/l` 记住当前在不在备用屏幕，异常退出时走 `abandonRaw()`：恢复 line
discipline、离开备用屏幕、复位 SGR、显示光标、补一个换行。

![tetris 在一个 800x600 的窗口里](release/games-tetris-smallwindow.png)

## 诊断：`?diag=1`

键盘「没反应」可能断在三个地方，`?diag=1` 会在右下角同时显示三段的计数：

```
DSIX diag  (?diag=1)
keydown    15  last  /32          ← 浏览器给了页面几个键
xterm data 15  last 20            ← xterm 转出的字节
tty input  15  last 20            ← 真正交给 tty 的字节
tty        icanon=false echo=false isig=true
queued     1 byte(s), 0 reader(s) ← 卡在队列里没人读？
fg         pid 3                  ← 前台跑的是谁
term       116x34  font 14  sab yes  iso yes
```

对照着看就能定位：

- `keydown` 不涨：键没到页面（输入法、焦点、远程桌面）。
- `keydown` 涨、`xterm data` 不涨：xterm 没把键转出去（通常是 IME 在组字）。
- 前两个涨、`tty input` 不涨：页面到内核之间的问题。
- 三个都涨、`queued` 一直不减、`fg` 是游戏：程序没读——`icanon` 还是 `true`
  就说明它没进 raw 模式（这时上下键自然落到行编辑器的历史上）。

## 曾经怀疑的：窗口太小

症状：真实键盘上三个俄罗斯方块都「控制不了」，2048 却正常；自动化测试里四个全好。

原因不在键盘。用 CDP 接到出问题的那个浏览器上一看：

```
终端尺寸 70×22          （窗口 800×600，14px 字体，右侧文件树占掉 270px）
$ tetris -l 1
the screen is too small: must be at least 40x23, aborting:
```

`tetris` 直接退出了，**之后的上下键当然落在 shell 里**——那就是「上下被强制变成
选择最近的输入」。`tt` 其实要求 21 行、`ttytris` 要二十几行，同样塞不下；`2048`
不检查尺寸，画个 4×4 就完事，所以只有它「能用」。

修的是前端布局，不是游戏：

- 小窗口（`innerWidth < 900` 或 `innerHeight < 640`）把终端字体从 14px 降到 12px；
- 同一条 `@media` 里把工具栏从 34px 压到 26px；
- 文件树默认只在「又宽又高」（≥1000×620）时打开；
- 窗口大小跨过阈值时动态换字体并重新 fit。

效果（还是那台 800×600 的浏览器）：

| | 之前 | 之后 |
|---|---|---|
| 终端 | 70×22 | **82×27** |
| `tetris` | 报错退出 | 起得来，空格直落 0 → 19 分，高分表正常 |
| `tt` | 塞不下 | 空格直落 0 → 1 分 |
| `gomoku` / `snake` | 本来就能用 | 一样 |
| `ttytris` | 版面被压坏 | 记分栏正常，↑ 硬降 0 → 30 分 |

`ttytris` 的预览窗口有 19 行，再小一点的窗口还是会挤；`tetris` 的底线是 40×23。
真要在小屏上玩，把窗口拉大或按 F11 全屏最省事。
