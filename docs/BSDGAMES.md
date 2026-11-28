# bsd-games：12 个程序和 1 个脚本

> 状态：**能用**。bsd-games 2.17 里挑出不需要数据文件、不需要 `fork(2)` 的
> 那些，直接编成 wasm32-wasip1，链的是和 `nano` 同一份 ncurses。

![snake](release/bsdgames-snake.png)

| 程序 | 干什么 | wasm |
|---|---|---|
| `primes [START [STOP]]` | 区间内的素数 | 77 KB |
| `number [-n N]` | 打印随机数 | 34 KB |
| `caesar N` | ROT-N，读 stdin | 35 KB |
| `morse` | 摩斯电码，读 stdin | 32 KB |
| `random [DENOM]` | 随机数（bsd 那个，不是你熟悉的那个） | 40 KB |
| `pig` | 猪拉丁文 | 31 KB |
| `bcd` | 把文本打成穿孔卡片的样子 | 17 KB |
| `arithmetic` | 出算术题 | 35 KB |
| `pom` | 现在的月相 | 47 KB |
| `rain` | 字符雨，`^C` 停 | 205 KB |
| `snake` | 贪吃蛇，`x` 退出 | 221 KB |
| `gomoku` | 五子棋（先选 black/white，再输坐标如 `h8`） | 220 KB |
| `wargames` | 1983 年那部电影，原版是 `/bin/sh` 脚本，原样装进去 | — |

```
primes 100 130        # 101 103 107 109 113 127
echo hello world | caesar 3      # khoor zruog
echo abc | pig                   # abcway
echo SOS | morse                 # dit dit dit / daw daw daw / ...
pom                              # The Moon is Waning Gibbous (80% of Full)
rain / snake / gomoku / wargames
```

## 怎么做的

bsd-games 有自己的一套 `configure`（1998 年的 shell 脚本）和 `include/` 包装头，
那是为了在 SunOS/Ultrix/SCO 之间可移植。DSIX 上没必要走它：`scripts/build-bsdgames.mjs`
里每个游戏就是一条记录（源文件、要不要生成 `pathnames.h`），直接调
`compileWasm`，和 `src/c` 那些程序同一条路。

```
node scripts/fetch-games.mjs     # 解压 vendor/src/bsdgames_2.17.orig.tar.gz
node scripts/build-bsdgames.mjs  # 只重编这一批，装进 dist/fs/usr/bin
npm run build                    # 完整构建会自动带上
```

源码的 tarball 入了库（2.5 MB，带 sha256），因为 Debian 的 `Vcs-Git` 在 salsa 上、
这里连不通；版本固定为 2.17。

## 补的那些东西（都在 `vendor/wasi-compat/`）

wasi-libc 是 musl 系的，BSD 那套工具函数和头文件基本没有：

| 补的东西 | 为什么 |
|---|---|
| `include/err.h` + `dsix_bsd.c` | `err(3)`/`warn(3)`/`errx`/`warnx` 全家，按 `progname: 消息: strerror` 的格式打 |
| `dsix_bsd.c` 里的 `setprogname`/`getprogname` | 上面那套要打印程序名；BSD 程序还会自己调 `setprogname` |
| `setuid`/`setgid`/`setreuid`/`setregid`/… | BSD 游戏启动时习惯掉一次权限；DSIX 没有用户，也就在浏览器里当 root，直接返回 0 |
| `include/sys/cdefs.h` | `__RCSID`、`__COPYRIGHT`、`__unused`、`__BEGIN_DECLS`…… |
| `include/sys/param.h` | `MAXPATHLEN`、`MIN`/`MAX`、`howmany`、`setbit`/`isset`……并把 `sys/ttydefaults.h` 带进来 |
| `include/sys/ttydefaults.h` | `CTRL('z')` 这类控制字符宏（snake 的 `case CTRL('z')` 就是它） |
| `include/sys/endian.h` | `htobe32`/`le32toh` 之类的别名，wasm 是小端 |

`umask()`（WASI 没有权限位）是给 `tt` 加的，bsd-games 也用它。

## 只挑了一部分，为什么

`bsd-games` 一共 ~40 个程序，剩下这些**没有**移植，原因分三类：

- **要数据文件**：`fortune`（要 `.dat` cookie 库）、`quiz`（题库）、`hangman`（词表）、
  `monop`（卡片表）、`adventure`/`hack`/`rogue`/`phantasia`/`battlestar`/`sail`（整个
  世界数据文件）、`boggle`/`cribbage`/`mille`/`backgammon`/`canfield`/`tetris`
  （辅助数据或记分文件格式）。
- **要 `fork`/`exec`/`pty`**：`atc`（要 `fork` 出控制塔）、`hunt`（要 socket 和 `fork`）、
  `dm`（daemon）。
- **要 `setjmp`/`longjmp` 或 `alarm`**：`tetris`（SIGTSTP 用 `longjmp` 重画）、`worm`/`worms`
  （靠 `alarm(1)` 走时钟），wasm 的异常处理和信号目前到不了进程里。

数据文件那类其实可以做——把数据打进镜像、给 `fortune` 生成 `.dat` 都只是构建步骤；
fork 那类要等内核的 `fork()` 支持。

## 测试

```
node scripts/test-all.mjs bsdgames --jobs 1     # 21 项，约 32 秒
```

覆盖：`primes` 的区间边界、`caesar`/`pig`/`morse`/`pom`/`number` 的输出、`wargames`
脚本能跑、`rain` 画面在动且 `^C` 停得掉、`snake` 画得出场地并 `x` 退出、`gomoku`
能选边落子，以及每个 curses 程序退出后终端回到 cooked、没有页面异常。
