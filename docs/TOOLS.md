# 命令清单

由构建产物生成：`dist/fs/usr/bin`。共 170 个文件（含同一工具的 C/JS/wasm 变体）。
游戏和 bsd-games 不在其中——它们是软件包，见 [PACKAGES.md](PACKAGES.md)。

## 跑分

`sysbench`（软件包：`sysbench_1.0.20.dpk`）

sysbench 1.0.20 的 **cpu 测试**原样移植（`vendor/sysbench/sysbench.c`，内层循环逐字
保留），所以它打出来的 `events per second` 可以和别人的 sysbench 比。只有
`--threads=1`：wasm 没有 pthreads，多线程会明确拒绝。

```
$ sysbench --cpu-max-prime=10000 --time=5 cpu run
CPU speed:
    events per second:   836.xx
```

数字与测量方法见 [BENCH.md](BENCH.md)。

## 备份与恢复

`dsixbackup`

```
dsixbackup [FILE.zip]        # 把 /home /root /etc /var /usr/local 打成一份快照
dsixbackup list FILE.zip     # 看里面有什么
dsixbackup restore FILE.zip  # 恢复（--dry-run 只看计划）
```

快照是普通 ZIP（`snapshot.json` + `files/`），每个文件带 sha256；恢复前整体校验，
不对就一份都不写。要把它带出浏览器：文件树里点中它，预览栏右上角的 **⭳** 下载。
详见 [BACKUP.md](BACKUP.md)。

## 包管理

`dsixpm`

```
dsixpm install FILE.dpk…   # 装（--dry-run / --upgrade / --force）
dsixpm remove NAME…        # 卸（被依赖就拒绝）
dsixpm list / info / files / owner / verify
dsixpm build DIR -o X.dpk  # 在系统里造包
```

包是普通 ustar 归档（`manifest.json` + `payload/`），装到 `/usr/local`，记录在
`/var/lib/dsixpm/installed.json`，随 IndexedDB 持久化。格式、依赖规则与限制见
[PACKAGES.md](PACKAGES.md)。

## 编辑器

`nano` · `pico` · `vi` · `ed` · `sed`

`nano` / `pico` 是**真的 GNU nano 8.7.1**（wasm + ncurses 6.4，terminfo 编进库里）：
`^O` 保存、`^X` 退出、`^K`/`^U` 剪切粘贴、`^W` 搜索、`^G` 帮助、多缓冲区、UTF-8。
细节与限制见 [NANO.md](NANO.md)。

## 游戏（软件包）

`2048` · `cmatrix`

两个都是原版程序编成 wasm（`scripts/build-games.mjs`），链同一份 ncurses；从 2.0 起
它们不在 base 镜像里，先 `dsixpm install 2048_1.0.3.dpk`。俄罗斯方块
在 bsd-games 那组里（`tetris`）。小窗口下前端会自动切紧凑模式，否则 `tetris` 会因为
终端只有 70×22（它要 40×23）直接退出。细节见 [GAMES.md](GAMES.md)。

## Rogue（软件包）

`rogue`

Rogue 5.4.4（bsd-games non-free 那半）编成 wasm，curses 画地牢。软件包
`rogue_5.4.4.dpk`；`hjkl` 移动、`i` 背包、`S` 存档、`Q` 退出、`rogue -s` 看排行榜。
见 [ROGUE.md](ROGUE.md)。

## 游戏（bsd-games，软件包）

`primes` · `number` · `caesar` · `morse` · `random` · `pig` · `bcd` · `arithmetic`
· `pom` · `rain` · `snake` · `gomoku` · `tetris` · `ppt` · `worms` · `wargames`

bsd-games 2.17 的精简移植，同样从 2.0 起是软件包（`bsdgames_2.17.dpk`），
见 [BSDGAMES.md](BSDGAMES.md) 和 [PACKAGES.md](PACKAGES.md)。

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

## 权限与链接

`chmod` · `chown` · `ln -s` · `readlink` · `realpath` · `ls -l`

```
chmod 644 note.txt          # 八进制
chmod u+x,g-w note.txt      # 符号：u/g/o/a 与 +/-/=
chmod -R 755 bin            # 递归
chown 0:0 file              # 只有 root 能改属主
ln -s /usr/bin/ls quick     # 软链接（硬链接不支持，会说明原因）
readlink quick              # /usr/bin/ls
readlink -f quick           # /usr/bin/ls（解析到底）
ls -l                       # lrwxrwxrwx、真实 mode、属主、-> 目标
```

权限是内核真的会检查的：`chmod 644 prog` 之后 `./prog` 起不来（root 也一样），
`chmod 700 dir` 之后别的账号连 `ls` 都不行。细节见 [PERMISSIONS.md](PERMISSIONS.md)。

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

