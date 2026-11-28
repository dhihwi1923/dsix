# 四个街机程序：ttytris / tt / 2048 / cmatrix

> **状态：暂时隐藏。** `scripts/build.mjs` 里 `INSTALL_GAMES = false`，四个程序都不装进
> 镜像，`help` 里也不再列出。源码、构建脚本、补丁、测试全都在，改一行就能装回去。
>
> 隐藏的原因不是移植失败——在自动化测试里四个都能跑、按键都有反应——而是**在真实
> 键盘上，凡是「ncurses + 超时读键」的俄罗斯方块都收不到键**，而 2048（自己
> `tcsetattr` + 普通阻塞 `read`）是好的。这个矛盾还没查清，见最后一节。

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

## 还没查清的那件事

真实键盘上，**三个俄罗斯方块都收不到键**（画面不动），**2048 可以**。自动化测试
（Playwright，Chromium）里四个都正常。已知：

- 2048 = 普通阻塞 `read`；三个俄罗斯方块都通过 ncurses 读、都带 `nodelay`/`timeout`。
- `keyshow`（`src/c/keyshow.c`，镜像里有）会逐次打印 `read(2)` 的字节：在 Chromium 里
  方向键是完整的一包 `1b 5b 44`，字母是单字节。
- 中文输入框抢焦点那个 bug 已经修了（`sendIme` 之后焦点还给终端），不是这个。

要继续查，请在**出问题的那台机器**上跑：

```
keyshow-w        # 按几个方向键和字母，5 秒不动就结束
```

把输出贴回来就能定位：如果它一行都没有，键根本没到进程；如果每次只有 1 字节，
说明 ESC 序列被拆开了；如果字节正常，那问题就在 ncurses 的 `select` 那一步。
