# GNU nano：移植完成

> 状态：**能用了**。`nano` / `pico` 在 DSIX 里是真的 GNU nano 8.7.1，编译成 wasm，
> 链的是真的 ncurses 6.4，不是 JS 仿的编辑器。

![nano 在 DSIX 里](release/nano.png)

```
$ nano /tmp/note.txt
  GNU nano 8.7.1                          /tmp/note.txt                        Modified
你好，世界
hello from nano
^G Help   ^O Write Out   ^F Where Is   ^K Cut   ^T Execute   ^C Location   M-U Undo
```

## 怎么跑起来的

三条链，缺一不可：

```
wasi-sdk clang ──► nano 8.7.1 源码 ─┐
                                   ├──► nano.wasm (567 KB) ──► wasm-host.js ──► /usr/bin/nano
ncurses 6.4 ──► libncursesw.a ─────┘
     ▲
     └── terminfo 编进库里（--with-fallbacks），浏览器里没有 /usr/share/terminfo
```

| 部件 | 位置 | 说明 |
|---|---|---|
| nano 源码 | `upstream/nano-8.7.1`（不入库） | `scripts/fetch-nano.mjs` 下载 + 打补丁 |
| ncurses | `upstream/ncurses`（不入库，v6.4） | 交叉编译成 `libncursesw.a` + `libtinfow.a` |
| 补丁 | `vendor/nano/nano-wasi.patch` | 只有一处：`getdtablesize()` 在 WASI 上不能碰 `getrlimit` |
| 终端垫片 | `vendor/wasi-compat/` | 见下 |
| 构建 | `scripts/build-nano.mjs` | `npm run build` 会自动调，没有 upstream 就跳过 |

## wasi 缺的那一层（这才是真正的工作量）

wasi-libc 没有终端概念，ncurses 和 nano 一碰到就编译不过。`vendor/wasi-compat/`
用 `#include_next` 包住真头文件，只补缺的那些声明，实现全部落在两个新 trap 上：

| 文件 | 补什么 |
|---|---|
| `include/termios.h` + `dsix_termios.c` | `struct termios`、`tcgetattr`/`tcsetattr`/`cfmakeraw`（trap 903：读写 lflag 的 ICANON/ECHO/ISIG） |
| `include/sys/ioctl.h` | `TIOCGWINSZ`、`struct winsize`（trap 902） |
| `include/signal.h` + `dsix_signal.c` | `sigset_t`、`struct sigaction`、`sigaction`/`sigprocmask`/`kill`（wasi-libc 只有 `signal()`/`raise()`） |
| `include/pwd.h` + `dsix_pwd.c` | `getpwuid`/`getpwnam`/`getpwent`、`getuid`/`geteuid`、`getlogin`、`clock` |
| `include/unistd.h` + `dsix_fs.c` | `getcwd`/`chdir`/`realpath`（trap 183/12） |
| `include/stdlib.h` + `dsix_tmp.c` | `mkstemp`/`mkstemp`/`mkdtemp`（WASI 把临时目录整块藏了，但 DSIX 有 /tmp） |
| `include/sys/wait.h` | `WIFEXITED` 一族（真 fork 不存在，speller 已关掉） |

这些不是一次性胶水：任何要跑在 DSIX 里的 C 程序都能用（`npm run cc` 编的程序也会
自动链上）。`ttyinfo` 就是为验证它们写的工具：

```
$ ttyinfo
winsize  rows=30 cols=102
termios  icanon=1 echo=1 isig=1 vmin=1 vtime=0
isatty   0=1 1=1 2=1
```

## 顺手修掉的两个内核/host bug

移植过程中撞见的，都不是 nano 特有的：

1. **`poll_oneoff` 原来是个空壳**（直接返回「没有事件」）。任何用 `select`/`poll`
   的程序都会看到「永远没有输入」——ncurses 等 ESC 后面的 `[A` 等不到，把方向键
   拆成字母 `A`/`B`/`C`/`D`。现在真做了：stdin 用 `FIONREAD` 查队列，时钟订阅按时
   超时，`Atomics.wait` 睡眠不空转。**顺带发现 WASI 的 subscription 布局是
   `userdata(8) | tag(1) | padding | payload(16)`，我一开始按 8 取 fd，全是错的。**
2. **`path_filestat_get` 读错了 `st_mode` 的偏移**（读 16 = `st_nlink` 而不是 24），
   于是所有目录都被当成普通文件，nano 启动就报 `Path '.' is not a directory`。
   也修了。
3. **全屏程序退出后光标位置错乱**：tty 记「当前行是什么」（用来重绘提示符），
   把全屏程序的输出也算进去了——那些输出几 KB 没有换行、全是转义序列，于是下一次
   重绘把整坨转义序列又写了一遍，光标飞到别的行、屏幕被 `\x1b[J` 抹掉。现在
   `trackScreenLine` 会先剥掉转义序列，并且任何 raw→cooked 的切换（exit、`/proc/tty/*`、
   wasm 的 `tcsetattr`）都会清掉这份记录并让行编辑器重新起笔。vi/less/top/nano 都验过。

## 现在能做什么

- 打开 / 新建 / 另存为，`^O` 保存、`^X` 退出（有改动会问）
- 方向键、Home/End、PgUp/PgDn、`^K` 剪切、`^U` 粘贴、`^W` 搜索、`^\` 替换
- `^G` 帮助页（就是上面那份快捷键表）、`^C` 显示光标位置、`^/` 跳行
- 多缓冲区（`M-<` / `M->`）、`^R` 读文件、`^T` 执行外部命令（WASI 没有 fork，会报错，见下）
- 中文：UTF-8 输入、按两列宽排版，配合工具栏的「中」输入框还能从手机输入法粘进来
- `pico` 是指向同一个程序的别名（nano 的 pico 兼容模式）

## 路径解析：一个绕不开的歧义

wasi-libc 在设计上**没有工作目录**：程序调 `open("x")` 时，它把 `x` 原样交给运行时，
而 `open("/etc/passwd")` 会被它剥掉开头的 `/` 变成 `etc/passwd` 才交出来。所以宿主
看到的 `note.txt` 和 `/note.txt` 是**同一个字符串**，必须猜。

现在的规则（`src/runtime/wasm-host.js` 的 `stageResolved`/`tryPath`）：

1. 先按内核的 cwd 解析（相对路径本来就该这样）
2. 只有下面两种情况才回退到根目录：
   - 路径**带目录**（`etc/passwd`），且 cwd 下那一层父目录根本不存在
   - 路径**只有一级**（`tmp`），且根目录下的同名项**是目录**

于是：

| 命令（cwd = `~`） | 结果 |
|---|---|
| `nano note.txt`（`/note.txt` 存在） | 打开 **新文件** `~/note.txt`，不碰 `/note.txt` |
| `nano /tmp/x` | `/tmp/x` |
| `cat /etc/passwd` | `/etc/passwd` |
| `stat /tmp` | `/tmp`（`tmp` 是目录） |
| `cat /foo.txt`（根目录的普通文件） | ⚠️ 找不到——字符串和 `foo.txt` 一样，无法区分 |

最后一行是这套模型的固有代价，只能靠"把工作目录设对"回避。

## 关掉了什么（诚实清单）

| 关掉 | 原因 |
|---|---|
| `--disable-speller/linter/formatter` | 这三样要 `fork()` + `waitpid()` 去跑外部命令，WASI 没有进程 |
| `--disable-libmagic` | libmagic 需要读 /usr/share/misc/magic，体积也大 |
| `--disable-nls` | 没有 gettext 目录，中文界面本来也没有翻译 |
| SIGWINCH | 内核会发，但 wasm 进程收不到信号。改窗口大小后画面不会自动重排，按 `^L` 重绘 |
| `^Z` 挂起 | raw 模式关掉 isig，`^Z` 只是普通字节；用 `^X` 退出 |

## 测试

`test/nano.mjs`，21 项，覆盖：版本号、curses 渲染、打字、`^O`/`^X`、退出后终端恢复、
`cat` 验证落盘、方向键 + End、`^W` 搜索、`^G` 帮助、未保存确认、中文保存、`pico` 别名。

```
node scripts/fetch-nano.mjs    # 一次性：下载 nano + 克隆 ncurses
npm run build                  # 自动编 ncurses + nano，装进 fs.data
node test/nano.mjs
```

## 体积

| 项 | 大小 |
|---|---|
| `nano.wasm`（strip 后） | 567 KB |
| 其中 ncurses + terminfo | ~250 KB |
| 安装后的包装文件（base64） | ~760 KB × 2（nano + pico） |

`fs.data` 从 9.7 MB 涨到 11.3 MB，`toy.zip` 12.5 MB，离 50 MB 上限还很远。

## 下一站

按 [`docs/NANO.md`](NANO.md) 原来的计划，接下来才是 `vim`——它要的 syscall 面比 nano
大一圈（`fork`、真信号、更多 ioctl）。不过地基已经是通的了：`termios`、`ioctl`、
`poll`、`sigaction` 现在都有真的实现在那。
