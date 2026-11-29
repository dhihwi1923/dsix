# 命令清单

由构建产物生成：`dist/fs/usr/bin`。共 152 个文件（含同一工具的 C/JS/wasm 变体）。

## 编辑器

`nano` · `pico` · `vi` · `ed` · `sed`

`nano` / `pico` 是**真的 GNU nano 8.7.1**（wasm + ncurses 6.4，terminfo 编进库里）：
`^O` 保存、`^X` 退出、`^K`/`^U` 剪切粘贴、`^W` 搜索、`^G` 帮助、多缓冲区、UTF-8。
细节与限制见 [NANO.md](NANO.md)。

## 游戏

`2048` · `cmatrix`

两个都是原版程序编成 wasm（`scripts/build-games.mjs`），链同一份 ncurses。俄罗斯方块
在 bsd-games 那组里（`tetris`）。小窗口下前端会自动切紧凑模式，否则 `tetris` 会因为
终端只有 70×22（它要 40×23）直接退出。细节见 [GAMES.md](GAMES.md)。

## 游戏（bsd-games）

`primes` · `number` · `caesar` · `morse` · `random` · `pig` · `bcd` · `arithmetic`
· `pom` · `rain` · `snake` · `gomoku` · `tetris` · `ppt` · `worms` · `wargames`

bsd-games 2.17 的精简移植，见 [BSDGAMES.md](BSDGAMES.md)。

## 文本

![less 在 DSIX 里](release/viewers-less.png)

`less` · `more` —— **真的 GNU less 668**（wasm + ncurses）：
space/b 翻页、`g`/`G`、`/` 搜索、`n`/`N`、`-N` 行号、`-S` 不折行；`more` 是同一程序在
`argv[0]=more` 时的 more 模式（`--More--` 提示）。

![more 的 --More-- 提示](release/viewers-more.png)

`cat` · `head` · `tail` · `wc` · `tee` · `tac` · `rev` · `fold` · `expand` · `unexpand` · `nl` · `split` · `paste` · `shuf` · `cut` · `tr` · `sort` · `uniq` · `comm` · `cmp` · `diff` · `grep`

## 查找/信息

`find` · `which` · `stat` · `du` · `df` · `ls`

## 数字/编码

`expr` · `printf` · `od` · `hexdump` · `xxd` · `strings` · `base64` · `base32` · `uuencode` · `uudecode` · `cksum` · `md5sum` · `sha1sum` · `sha256sum` · `factor` · `ipcalc` · `seq`

## 进程

`ps` · `top` · `kill` · `killall` · `pidof` · `pgrep` · `pkill` · `pstree` · `nice` · `renice` · `time` · `timeout` · `watch` · `sleep` · `usleep` · `yes`

## 文件操作

`cp` · `mv` · `rm` · `mkdir` · `rmdir` · `touch` · `ln` · `unlink` · `truncate` · `install` · `mktemp` · `split` · `dd` · `sync`

## 归档

`tar`（ustar，无 gzip）

`tar -cf out.tar DIR` · `tar -tf out.tar` · `tar -xf out.tar -C DIR`
`tar -cf - DIR | ...` 和 `tar -xf -` 走管道，二进制内容是字节精确的。
长文件名用 GNU `L` 记录，GNU tar 能直接读。

## 系统/其它

`uname` · `hostname` · `uptime` · `neofetch` · `free` · `nproc` · `id` · `whoami` · `groups` · `logname` · `env` · `printenv` · `date` · `cal` · `banner` · `clear` · `reset` · `stty` · `tty` · `sh` · `login` · `passwd` · `su` · `help` · `awk` · `wget` · `curl` · `ascii`

## 语言

`python` · `mpy` · `micropython`（都是同一个 MicroPython 1.26.1 wasm）

`python -c "..."` · `python FILE` · 「无参数」进 REPL（行编辑 / 历史 / `^C` / `^D`）


`neofetch` 的信息全部来自内核自己的 `/proc`（version/uptime/meminfo/cpuinfo）和 `/usr/bin` 的条目数。

## 设备

`/dev/tty` · `/dev/tty0` · `/dev/console` · `/dev/ttyS0` · `/dev/null` · `/dev/zero`

`/dev/ttyS0` 是内核日志串口（64 KB 环形缓冲），`head -3 /dev/ttyS0` 能看到本次会话的启动与 exec/exit 记录；工具栏的「串口」按钮读的是同一份缓冲（`?consoles=1` 时它在标签栏里）。

## 其它

`basename` · `dirname` · `dos2unix` · `echo` · `exec` · `false` · `fork-demo` · `hello` · `hello-socket` · `http-example` · `ld` · `node` · `pipeline-example` · `priority-test` · `readlink` · `realpath` · `socket-example` · `true` · `unix2dos` · `xargs`

