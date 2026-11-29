# DSIX — 浏览器里的 POSIX 系统

**1.1 「Armor」** · 内核、shell、编辑器、工具链全在浏览器里，每个进程一个 Web Worker。
不是虚拟机，没有系统镜像。基于 Browsix 的进程模型与内核思想（见文末「上游与许可」）。

---

### Python

`python` / `mpy` / `micropython` 是 **MicroPython 1.26.1 编译成的 wasm**，
454 KB，跑在内核的 WASI 通道上：

```
$ python -c "print(1/2, 2**100)"
0.5 1267650600228229401496703205376
$ python
MicroPython v1.26.1 on 2026-11-27; dsix with wasm32
>>> import os; os.listdir('/etc')
['dsix-caps', 'dsix-release', 'hostname', 'motd', 'passwd', 'shadow']
```

不是 JS 模拟：浮点、大整数、递归、异常、`json`/`re`/`time`/`random`/`struct`、
文件读写、管道重定向都是解释器自己在跑。REPL 的行编辑和历史由 MicroPython
自己做（终端进 raw 模式），`^D` 退出。

`^C` 能打断**正在跑的循环**——wasm 收不到信号，所以内核把中断「存着」，
解释器每 65536 次跳转问一次内核（trap 901），拿到就抛 `KeyboardInterrupt`：

```
>>> while 1: pass
...
^C
Traceback (most recent call last):
  File "<stdin>", line 1, in <module>
KeyboardInterrupt:
>>>
```

进程还活着，shell 不受影响；卡在 `input()` 里也能打断。
细节、坑和「还差什么」在 [docs/MICROPYTHON.md](docs/MICROPYTHON.md)。

### ^C 与登录进程

`^C` 只打断**前台**读者。之前连后台的 `login` 一起 EINTR，browser-node 把它
变成 stdin 上的一个未捕获 `error` 事件，login 进程直接崩掉；前端看到"会话进程
退出"就又起了一个 login，压在还活着的 shell 上面——表现出来就是"按 ^C 把 sh
干掉了"。现在：

- `Tty.interruptReader()` 只对前台 pid/pgrp 生效
- login 在 stdin 上挂了 `error` 监听（EINTR 不再致命）
- 前端在 login 退出时先看 `kernel.ttyShellPid` 是否还活着，活着就不重启

测试用 `?user=browsix` 自动登录（写一个一次性的 `/tmp/.autologin`），
`test/login.mjs` 仍然走真实提示符。

## `reset`

`clear` 只写转义序列；终端被程序弄坏（`stty -echo`、残留半行、颜色错乱）时需要
更强的东西：

```
# stty -echo
# reset          ← 盲打也能执行
#                ← 屏幕清空、回显回来
```

`reset` 做三件事：

1. 写内核控制文件 `/proc/tty/reset` → `echo`/`icanon`/`isig` 全部恢复、丢弃未提交
   的输入行和编辑器的半行（这条不依赖终端当前是否可用）
2. 发 `ESC c`（RIS，整屏+滚动缓冲+属性复位）
3. 补一发 `ESC[3J ESC[2J ESC[H`，给不支持 RIS 的终端

## 两种运行模式

页面启动时自己检测环境，不需要两份代码：

| | 完整模式 | 沙箱模式（TOY / 无 COOP-COEP） |
|---|---|---|
| `SharedArrayBuffer` | 有 | **没有** |
| shell / 管道 / 编辑器 / JS 工具 | 全部可用 | 全部可用 |
| C/wasm 程序 | 可用（wasi-sdk、emscripten） | 不可用（会给出说明，不是静默失败） |
| 持久化 | IndexedDB + localStorage | 内存，刷新即丢 |
| 落地页徽标 | 「完整模式」 | 「沙箱模式：无 SharedArrayBuffer」 |

`caps` 命令随时告诉你当前页面是哪一种。

### 提交给平台

```bash
npm run build          # 构建 + 打包 dist/fs.data + 生成 dist/pkg/*.dpk
npm run pack:toy       # 生成 dist-toy/ 和 toy.zip
```

`dist/pkg/` 是软件包下载目录：游戏与 bsd-games 不再编进镜像，而是打成 `.dpk`，
在系统里 `dsixpm install` 装上。格式与用法见 [docs/PACKAGES.md](docs/PACKAGES.md)。

`pack-toy` 会检查平台的硬性规则：

- `index.html` 在 ZIP 根目录，且 ≤ 1 MB（现在 8 KB）
- 只有白名单后缀（`.html/.js/.data/...`）—— 文件系统整棵树打成 `fs.data`（stored ZIP），所以没有无扩展名文件被过滤
- 全部相对路径（`./fs.data`、`fs/boot/kernel.js`），能在 `/toy/<slug>/` 下工作
- 总量 8.1 MB，远低于 50 MB

`test/toy.mjs` 会用**普通静态服务器**（不带 COOP/COEP）把 `dist-toy` 挂在 `/toy/demo/` 下跑一遍，确保提交物真的能启动。

## 登录

开机后的第一件事是登录，和真终端一样：

```
browsix login: root
Login refused: root has no password set
browsix login: browsix

Welcome to DSIX!
This project aims to carry on the spirit of Browsix and bring a fully POSIX-compatible environment to the browser!
…
#
```

规则：

| 用户 | 状态 | 行为 |
|---|---|---|
| `root` | 无口令（默认） | **拒绝登录**——空口令的 root 是漏洞不是便利 |
| `browsix` | 无口令（默认） | 直接进，不问口令 |
| 任意用户 | 有口令 | 提示 `Password:`（回显关闭），错三次不会锁定，只是重来 |
| 不存在 | — | `Login incorrect`，重新提示 |

- 登录成功后打印 `/etc/motd`，再起 shell；`exit` 回到登录提示符（getty 行为：
  login 进程退出后前端立刻起一个新的）
- 登录 shell **落在自己的家目录**（`/home/browsix`、`/root`）：`login` 把
  `DSIX_LOGIN_HOME` 放进环境，`/etc/profile`（经 `$ENV` 被 dash 读取）`cd` 过去并
  立刻 unset，所以嵌套 `sh` 不会跟着跳回家目录
- 登录 shell 的身份是**真的**（`BROWSIX_UID` → 内核 `Task.uid`），`id` 显示
  `uid=1000(browsix)`，作业控制、`su`、`/proc/self/status` 都一致
- 想给 root 设口令：`su -c 'passwd root'`（`su` 仍允许空口令 root，因为这是
  唯一的入口；登录则严格）

实现是 `/bin/login`（`src/bin/login.js`）。顺带修了 BrowserFS 的一个老 bug：
它用同步 XHR 读文件后按 `charCodeAt` 往 Buffer 里写，`charset=x-user-defined`
在 Worker 里不生效，UTF-8 文件会被截断成 NUL——`/etc/motd` 里的破折号之后
整行都丢了。现在改成 `responseType='arraybuffer'` 逐字节拷贝。

## 用户与身份

| 命令 | 行为 |
|---|---|
| `tty` | 打印 `/dev/tty`；stdin 不是终端时输出 `not a tty` 并退出 1 |
| `uptime` | 读 `/proc/uptime` + `/proc/loadavg`，格式 ` 20:11:05 up 12 min,  1 user,  load average: …` |
| `su [-c CMD] [USER]` | 默认切 root；有口令就提示，`-c` 跑一条命令 |
| `passwd [USER]` | 改口令；改别人的（非 root）会被拒，非 root 改自己要先验旧口令 |

身份是真的（不是只改环境变量）：内核在 `exec` 时从 `BROWSIX_UID/GID` 取出
uid/gid 存进 `Task`，`/proc/<pid>/status` 读的就是它，`id`/`whoami` 也读 `/proc/self/status`。
所以 `su -c id` 得到的是 **`uid=0(root)`**，而 `su -c 'cat /proc/self/status'` 里的
`Uid:` 也是 0。

口令存在 `/etc/shadow`（`<salt>$<djb2>` 格式，**不是**密码学安全的哈希——这里没有对手，
只有"两次输入是否一致"），`su`/`passwd` 通过 `/proc/tty/echo` 关闭回显再读口令。

## /proc

内核合成一个像样的 procfs（不是空目录）：

```
/proc/version   Browsix version 1.0-amethyst-<提交> (build@<时间>) wasm/js Browsix-Reborn
/proc/cpuinfo   processor / model name "Browsix Virtual CPU (wasm32)" / flags wasm js posix
/proc/meminfo   MemTotal / MemFree / MemAvailable（Chrome 下取 performance.memory）
/proc/uptime    开机秒数
/proc/loadavg   0.00 0.00 0.00 <运行中>/<总数> <最后一个 pid>
/proc/stat      cpu 行、processes、procs_running
/proc/self/     → /proc/<调用者 pid>
/proc/<pid>/    cmdline（NUL 分隔）、comm、status、stat、cwd、exe（后两个是符号链接）
```

内容在 **open 时生成一次**（快照语义，和真 procfs 一致），通过内核的 `fillBytes()`
快路径送出。`/proc/ps`、`/proc/kill`、`/proc/tty/*` 这些特供接口保留。

## 文件树

终端右侧常驻一个目录树（顶栏「文件树」按钮可隐藏，状态记在 localStorage）：

- 目录前面有 `▸/▾`，点一下展开/折叠；只读系统树（`/usr/bin` 之类）不展开就不会去读
- 文件右侧显示大小，**单击预览**，**双击**把完整路径打进命令行
- **预览固定读前 8 KB**：文本直接解码（最多 600 行），二进制显示 `hex dump`，
  任何文件都有内容可看
- 预览右上角 `↩` 切换**自动换行**（`pre-wrap`），设置会记住
- **面板左右可拖动**调整宽度（160px ~ 屏宽 60%），**预览上边缘**可拖动调整高度
  （60px ~ 树高 85%），两者都记在 localStorage
- **宽度变化会重新测量终端**（`fit.fit()` + `kernel.resizeTerminal`），所以
  dash 的换行列数、`stty size`、vim 之类的全屏程序都跟着变
- 每秒轮询一次，`mkdir`/`touch`/上传/持久化恢复出来的文件都会自动出现
- `overlay` 内部的 `.deletedFiles.log` 会被隐藏

## 落地页与 tour

打开页面先看到一张说明卡（不是直接掉进终端）：一句话说清"用 JavaScript 写的 POSIX 系统、不是虚拟机"，列出 1 秒开机 / 14 MB / 真管道 / 能跑自己的 C 程序，点「进入终端」按钮（或按 Enter）开始。

进去之后：

```
tour      # 自动演示：系统信息 → /proc → 管道 → top → 编辑器 → C 程序
caps      # 当前页面能做/不能做什么
help      # 全部命令，按用途分组
```

`?user=NAME` 或 `?skip=1` 会跳过落地页直接进终端（测试和自动化用）。
`?consoles=1` 打开多虚拟终端标签页（`+` 新建 / `×` 关闭）；默认隐藏。

## 新增的命令（夜班批次）

| 命令 | 说明 |
|---|---|
| `nano` / `pico` | **真的 GNU nano 8.7.1**（wasm + ncurses 6.4）：`^O` 保存、`^X` 退出、`^K`/`^U` 剪切粘贴、`^W` 搜索、`^G` 帮助、多缓冲区、UTF-8 |
| `vi` | 模态编辑器：`i a A I o O`、`h j k l w b e 0 $ gg G`、`dd cc yy dw cw y$`、`x X r R s S C D J ~ p P u`、`/ ? n N`、`:w :q :wq :q! :e :set nu` |
| `ed` | 行编辑器：地址 `. $ N /re/ ?re/ +N -N`、`a i c d p n l = j m t u`、`s/re/repl/[g]`、`g/re/cmd`、`w wq q q! r e f` |
| `awk` | 模式-动作、`$0..$NF`、`NR NF FS OFS ORS`、数组、`if/while/for/for-in`、`print/printf`、`BEGIN/END`、范围模式、`sub gsub split match substr index length toupper tolower sprintf` |
| `top` | `/proc` 实时视图（`-b` 批量、`-n` 次数、`-d` 间隔）；本内核没有 CPU 计时，`%CPU` 恒为 0 |
| `more` / `less` | **真的 GNU less 668**（wasm + ncurses）：space/b、`g`/`G`、`/`搜索、`n`/`N`、`-N` 行号、`-S` 不折行；`more` 是同一个程序在 `argv[0]=more` 时的 more 模式 |
| `touch` `which` `tac` `base64` `ascii` | 常规工具 |
| `primes` `caesar` `morse` `pig` `pom` `rain` `snake` `gomoku` `tetris` `ppt` `worms` `wargames` … | **bsd-games 2.17** 的精简移植（15 个游戏 + 1 个脚本）：全部编成 wasm，细节见 [docs/BSDGAMES.md](docs/BSDGAMES.md) |
| `2048` `cmatrix` | 两个**原版**街机程序编成 wasm：2048.c 1.0.3、cmatrix 2.0（俄罗斯方块在 bsd-games 那组里）。见 [docs/GAMES.md](docs/GAMES.md) |
| `dsixpm` | 包管理器：`.dpk`（普通 ustar）装到 `/usr/local`，带依赖/冲突/升级/校验。游戏和 bsd-games 自 2.0 起是包，不再预装。见 [docs/PACKAGES.md](docs/PACKAGES.md) |
| `rogue` | **Rogue 5.4.4**（bsd-games non-free）原版编成 wasm：24×80 地牢、背包、存档、`/var/games/rogue.scores` 排行榜。软件包（`rogue_5.4.4.dpk`）。见 [docs/ROGUE.md](docs/ROGUE.md) |
| `sysbench` | **sysbench 1.0.20 的 cpu 测试**原样移植成 wasm（`vendor/sysbench/`），单线程；`events per second` 可与原生 sysbench 对比。软件包（`sysbench_1.0.20.dpk`）。见 [docs/BENCH.md](docs/BENCH.md) |
| `dsixbackup` | 备份/恢复：把可写层（你的文件 + 已装的包）打成普通 ZIP，经文件树 ⭳ 下载到主机，拖回来 `restore`。见 [docs/BACKUP.md](docs/BACKUP.md) |
| `chmod` `chown` `ln -s` | **真的权限位与软链接**：mode/属主存在内核里，`chmod 644 prog` 之后 `./prog` 就起不来（root 也一样），`chmod 700 dir` 挡住别的账号；`ln -s` 的链接能被 `cd`/`open`/`exec` 穿透，随刷新和备份保留。见 [docs/PERMISSIONS.md](docs/PERMISSIONS.md) |

编辑器用法：

```
nano file.txt    # 真 GNU nano：^O 保存、^X 退出、^W 搜索、^G 帮助
vi file.txt      # i 进入插入，Esc 回普通，:wq 保存退出
ed -p '> ' f.txt # a 追加、. 结束、1,$p 打印、w 保存、q 退出
```

### fork()

`fork()` 没有堆快照，所以"子进程"是**重新执行同一个程序**：

```js
var fork = require('browsix-fork');
var pid = fork.fork();   // 子进程返回 0，父进程返回子进程 pid
if (pid === 0) { /* 子进程 */ process.exit(0); }
fork.waitpid(pid, function (st) { /* st.code */ });
```

默认关闭，`BROWSIX_FORK=1` 打开；`fork-demo` 是现成的演示。

## busybox 批次

| 命令 | 说明 |
|---|---|
| `find` | `-name -iname -type -maxdepth -mindepth -size -newer -empty -print -print0 -exec` |
| `expr` | 算术（`+ - * / %`）、比较（`= != < <= > >=`）、`&` / `\|`，退出码遵循 POSIX |
| `printf` | `%d %s %x %o %f %e %c %b`，支持 `-`/`0` 填充和宽度/精度 |
| `od` | `-A d/o/x`、`-t x1/o1/c` 及短选项 `-c -b -d -x -o`、`-N` |
| `xxd` / `xxd -r` | 十六进制转储与回转，`-p` 纯十六进制 |
| `strings` | `-n N` 最小长度 |
| `mktemp` | `-d`、`-p DIR`、模板 |
| `nproc` / `free` | 从 `/proc/cpuinfo`、`/proc/meminfo` 读取，`free -h/-m/-g/-b` |
| `pidof` / `pgrep` | `pgrep -f -l -x -n -o`；退出码 1 表示没找到 |
| `pkill` | `-f`、`-9`/`-TERM`…，通过 `/proc/kill` 发信号 |
| `pstree` | 从 `/proc/<pid>/stat` 的 ppid 构建进程树 |
| `readlink` | `-f` 规范化路径 |
| `truncate` | `-s N/+N/-N`（无 ftruncate，读写实现，适合文本） |
| `split` | `-l/-b/-d/-a/--additional-suffix` |
| `paste` / `fold` / `rev` / `shuf` | 常规文本工具 |
| `cmp` / `comm` | 字节比较、排序文件比较 |
| `timeout` | `-s SIGNAL SECONDS CMD`，超时返回 124 |
| `sha256sum` | 纯 JS SHA-256 |
| `dos2unix` / `unix2dos` | CRLF 转换 |
| `cal` / `banner` / `printenv` / `logname` / `groups` | 杂项 |
| `neofetch` | 一屏系统信息，全部读 `/proc`（暂时不画 logo） |
| `tar` | ustar 归档，二进制安全，可走管道 |
| `/dev/ttyS0` | 内核日志串口（64 KB 环），对应工具栏「串口」按钮 |

顺带修的一类问题：**写完立刻 `process.exit()` 会丢输出**（缓冲区还没刷），所有工具
改成"写到回调里再退出"；`cal`/`banner` 之类不显式退出的工具在管道读端提前关闭时
会挂住 shell，现在也统一在最后一次写之后退出。

## /usr/local

`/usr/local`（`bin`、`lib`、`share`）是属于用户的可写系统目录：

```
# cp /usr/bin/hello-w /usr/local/bin/mytool
# mytool
hello, world
```

- `PATH=/usr/local/bin:/usr/bin:/bin`，所以放进去的脚本/程序**直接按名字就能跑**
- 它的内容**参与持久化**（`/usr`、`/bin`、`/boot` 的其余部分仍然跳过——那是只读系统树）
- 刷新后仍在，直接执行

顺带修了一个 PATH 查找的 bug：browser-node 的 `spawn` 用 `err === -ENOENT`
判断"换下一个 PATH 目录重试"，但内核返回的是 `{errno: 2, code: 'ENOENT'}`
对象，条件永远不成立。以前 `PATH` 只有一个 `/usr/bin`，第一个候选就命中所以
没人发现；`/usr/local/bin` 排到前面之后，`time sleep` 就变成了
`time: sleep: not found`。

## 上传文件

把文件拖到窗口里，或者点顶栏「上传」。**拖放位置决定目标目录**：

| 拖到 | 落到 |
|---|---|
| 终端区域 | 文件树**最后展开的目录**（默认 `/home/browsix`） |
| 目录树里的某个**目录** | 该目录，并自动展开 |
| 目录树里的某个**文件** | 该文件所在的目录 |
| 目录树的**空白区** | `/` |

拖拽时会高亮目标行（绿色虚线框），空白区是整个列表的绿框。
上传结果只在终端右下角的**浮层提示**里显示（`已上传 2 个文件 → /etc`），
**不往终端回显**，免得打乱 shell 输出；失败也会用红色提示。

- 一次可拖多个文件；单个上限 16 MB（可写层是内存）
- 二进制按字节写入，不会被当文本损坏
- 上传内容会走持久化（刷新还在）

# browsix-posix — 浏览器里的 POSIX 终端

一个跑在浏览器里的类 Unix 系统：**Browsix 内核** + **真终端（tty）** + **dash 交互 shell**。
每个命令都是独立的 Web Worker 进程，管道、重定向、信号、文件系统都由内核调度。

```
# uname -a
Browsix browsix 0.9.2 browser wasm32 posix
# cd /usr/bin
# pwd
/usr/bin
# ls | head -8
cat
clear
cp
curl
echo
exec
false
grep
# echo piped | cat | cat
piped
# ps-not-there || echo "exit codes work: $?"
/bin/sh: 6: ps-not-there: not found
exit codes work: 127
```

![终端截图](test/demo.png)

---

## 快速开始

```bash
npm install          # 只为 esbuild / xterm
npm run build        # 打包内核 + 组装根文件系统 + 生成 index.json → dist/
npm run serve        # http://127.0.0.1:8099
```

打开页面就能得到一个可交互的终端。跑回归测试（需要 Playwright + Chromium）：

```bash
npm test             # 全部 14 个套件、184 项断言
npm run test:one editor   # 只跑某个套件
npm run audit        # sh 能力审计（27 项）
```

> 服务必须带 `Cross-Origin-Opener-Policy: same-origin` 和
> `Cross-Origin-Embedder-Policy: require-corp`（`scripts/serve.mjs` 已设置），
> 否则 `SharedArrayBuffer` 不可用，同步系统调用路径会失效。

---

## 这是纯前端项目吗？

**运行时是。构建期不是，托管有要求。** 实测一次完整会话（启动 + `ls /usr/bin | wc -l`）
只产生 16 个请求，全部是同源静态资源，没有任何 API 调用：

```
/                     index.html
/vendor/xterm.css     4 个前端静态文件
/vendor/xterm.js
/vendor/addon-fit.js
/terminal.js
/fs/boot/kernel.js    内核（也是静态文件）
/fs/index.json        BrowserFS 的文件清单
/fs/bin/sh            被执行的程序，按需加载
/fs/usr/bin/{ls,wc,node}
blob:http://127.0.0.1:8099/…   每个进程的 Worker
```

| 维度 | 是否有后端 |
|---|---|
| 进程调度 / 系统调用 / 文件系统 | ❌ 全在主线程 + Web Worker 里 |
| 用户数据存储 | ❌ 内存可写层，刷新即失，不上传（换 IndexedDB 也仍在浏览器内） |
| 遥测 / 上报 | ❌ 没有 |
| 静态托管 | ✅ 需要，而且**必须能设 COOP/COEP 响应头** |
| 构建 | ✅ 需要 Node（esbuild 打包 + 组装 fs + 生成 index.json） |

部署要求两条：

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

目的是拿到 `SharedArrayBuffer`（同步系统调用路径用）。副作用是**所有子资源必须自托管**
（xterm.js 已经 vendor 进 `web/vendor/`，不依赖 CDN）。

平台兼容性：Cloudflare Pages / Netlify / Vercel（用 `_headers` 或 `vercel.json`）/ 自建 nginx 都可以；
**GitHub Pages 不行**（不支持自定义响应头）。

### 打包发布

```bash
npm run build       # dist/（含 fs.data）
npm run pack:site   # → site/ + site.zip + deploy/nginx.conf
```

`site/` 只含页面真正会取的文件：`index.html`、`terminal.js`、`vendor/`、`fs/boot/kernel.js`、
`fs.data` —— `dist/fs/` 那 10 MB 是生成 `fs.data` 的原料，谁也不会去请求它。包里附带两个
「头」文件：`site/_headers`（Cloudflare Pages / Netlify 自动读取）和 `deploy/nginx.conf`
（一个已经写好 COOP/COEP 的 server 块，改 `server_name` 和 `root` 即可）。

```bash
rsync -av --delete site/ host:/var/www/br/
```

放到子域名上要一条 DNS 记录；不想动 DNS 就放到路径下（`dhihwi1923.qzz.io/br/`），把
`location /br/` 里加同样的三个 `add_header` 即可 —— 头是「按文档路径」生效的。

一个容易误会的地方：`curl` 并不是真的出网。内核的 socket 是进程内模拟，
`connect()` 只接受 `localhost` 且只连内核内部的端口注册表（`kernel.ts` 里写着
`TODO connect(): only localhost supported for now`）。所以没有任何真实网络出口。

---

## 架构

```
┌──────────────────────── 主线程 ────────────────────────┐
│  xterm.js  ◀── 输出 ──┐                                │
│     │                 │                                │
│     └── 键盘 ──▶ kernel.input()                         │
│                        │                               │
│                  ┌─────▼──────┐                        │
│                  │  Tty 设备   │  行规程 / 回显 / ^C / ^D │
│                  └─────┬──────┘                        │
│                  ┌─────▼──────────────────────────┐     │
│                  │  Browsix Kernel                 │     │
│                  │  进程表 · fd 表 · pipe · signal  │     │
│                  │  BrowserFS（XHR 只读 + 内存可写）│     │
│                  └─────┬──────────────────────────┘     │
└────────────────────────┼───────────────────────────────┘
             postMessage │
     ┌───────────────────┼────────────────────┐
     ▼                   ▼                    ▼
  /bin/sh            /usr/bin/cat         /usr/bin/ls …
  (dash, asm.js)     (browser-node)       (browser-node)
```

关键点：**tty 是内核里的一个 `IFile` 设备**，不是前端模拟。
因此进程内部 `isatty(0)` 为真，dash 会以交互模式启动，`read(2)` 会真正阻塞等待输入。

---

## 目录结构

```
src/kernel/          内核源码（上游 04f0830 + 我们的改动）
  tty.ts             ★ 新增：tty 设备（行规程、回显、信号、ioctl）
  kernel.ts          ★ 改：/dev/tty、systemTty、ioctl 数据回传、wait 状态编码
  pipe.ts            ★ 改：多写入排队 + EPIPE
src/browser-node/    进程侧运行时源码（来自上游，未改）
src/bin/             ★ 我们自己写的用户态程序（cat / head / help / clear …）
web/                 前端（xterm.js + 终端胶水代码）
scripts/build.mjs    构建：esbuild 打包 + 组装 fs + 生成 index.json
scripts/serve.mjs    带 COOP/COEP 的静态服务器
scripts/patch-dash.mjs  ★ 给预编译 dash 打二进制补丁（ioctl 回传）
test/                Playwright 回归测试
upstream/            上游仓库（未修改，用作对照与同步基线）
vendor/browsix-package/  npm browsix@0.9.2 解包（预编译内核/用户态/dash）
```

---

## 相对上游 Browsix 改了什么

上游停在 2019 年，只支持"一次性执行命令 + 抓 stdout"，没有终端。要让它变成可用系统，
需要修的东西按重要性排列：

### 1. 新增 tty 设备（`src/kernel/tty.ts`，477 行）

- `Tty`：输入队列、行缓冲、`readWaiter` 挂起语义（与 `Pipe` 同构）、
  `icanon`/`echo`/`isig`、`^C`→SIGINT、`^D`→EOF、退格擦除（UTF-8 安全）、窗口大小。
- `TtyFile implements IFile`：每个 fd 一个视图，共享同一个 `Tty`。
- 输出方向做 **ONLCR**（`\n`→`\r\n`），否则所有程序输出都会在终端上阶梯状错位。

### 2. 内核接线（`src/kernel/kernel.ts`）

- `open()` 特判 `/dev/tty`、`/dev/console`、`/dev/tty0` → `TtyFile`（上游只有 `/dev/null`）。
- 新增 `attachTerminal()` / `input()` / `resizeTerminal()` / `systemTty()`。
- `spawn()` 增加 `initialFiles` 参数，让 fd 0/1/2 直接挂到终端上。
- 前台进程跟踪：`ttyFgPid`，`^C` 只打前台，且**打到 shell 时不会杀掉 shell**，
  而是让它丢弃当前行重新出提示符（真实 shell 的行为）。

### 3. ioctl 数据回传

上游 `ioctl` 直接 `return -ENOTTY`，且 emscripten 侧只传 `(fd, request)`，
内核拿不到用户缓冲区指针。结果：dash 的 `tcgetpgrp()` 读到垃圾值 → 认为自己是后台任务 →
死循环 `kill(0, SIGTTIN)`（实测每秒数百次，永远出不了提示符）。

修法：
- `scripts/patch-dash.mjs` 改预编译 dash 的 `___syscall54`，把 `argp/len` 一起传下去，
  并把内核返回的数据写回进程堆；
- 内核实现 `TCGETS/TCSETS/TIOCGWINSZ/TIOCGPGRP/TIOCSPGRP/FIONREAD`，
  返回真实 `termios` / `winsize` / 前台进程组。

### 4. 三个"看起来能用、其实有 bug"的内核行为

| bug | 现象 | 修法 |
|---|---|---|
| `wait4` 状态编码错 | `exit(1)` 被 shell 当成"被 SIGHUP 杀死"，每次出错都多打一行 `Hangup` | 按 POSIX 编码 `(code & 0xff) << 8` |
| `fcntl(F_DUPFD)` 语义错 | `echo x > f` 之后每条命令都报 `Cannot set tty process group (Bad file descriptor)` | 上游把 F_DUPFD 当成 `dup3(fd, arg)`；正确是"最小空闲 fd ≥ arg"。dash 的 `movefd()` 因此踩掉了自己的 tty fd |
| `O_APPEND` 无效 | `echo a > f; echo b >> f` 文件里只剩 `b` | `RegularFile.write` 总传显式 position；O_APPEND 要传 `null` |
| pipe 只记一个写等待者 | 大文件管道静默截断（64K/256K 边界）、随机丢数据 | 改成等待者队列，一次释放多个 |
| 管道关闭后写入不报错 | `yes \| head -3` 永不结束 | 写已关闭管道返回 `EPIPE` |

### 5. 用户态重写（`src/bin/`）

上游 `cat`/`head` 在大文件上会截断且报 `cat: undefined`：

- `cat`：改用 flowing mode 流式读，**退出前等所有 write 回调**（否则 worker 被回收，
  管道里未确认的数据直接丢失——这正是 561294 字节的文件只读到 262144 的原因）。
- `head`：支持 `-n N` 与 `-NUM`，够了就停，并关闭上游写端。
- 新增 `help` / `clear` / `uname` / `hostname` / `true` / `false` / `yes`。
- 构建时给所有上游 coreutils 注入 `strerror`，把 `err.message`（undefined）
  换成 `No such file or directory` 这类真正的文案。

### 6. 构建链

上游的 `make` 需要 node 4/8 + gulp 3 + bower + Polymer 1 + browserify + TS 2.4，
2026 年基本装不起来。现在：

```bash
esbuild src/kernel/kernel.ts --bundle --format=iife \
  --external:webworker-threads --define:RELEASE=false \
  --banner:js="var global=globalThis;" --outfile=dist/fs/boot/kernel.js
```

54ms 出包，不需要任何旧时代依赖。内核从 TS 源码直接构建，改动可审。

---

## 键盘

| 按键 | 行为 |
|---|---|
| `↑` / `↓` | 历史上下翻（持久化到 localStorage，刷新后仍在） |
| `Ctrl-R` | 反向搜索历史 |
| `←` / `→` / `Home` / `End` | 行内移动 |
| `Ctrl-A` / `Ctrl-E` | 行首 / 行尾 |
| `Ctrl-K` / `Ctrl-U` / `Ctrl-W` | 删到行尾 / 删到行首 / 删一个词 |
| `Alt-B` / `Alt-F` / `Alt-D` | 按词移动 / 删词 |
| `Delete` | 删光标处字符 |
| `Tab` | 补全命令名与文件路径（唯一匹配直接补，多匹配列出来） |
| `Ctrl-L` | 清屏重绘 |
| `Ctrl-C` | 放弃当前行 / 中断前台进程组 |
| `Ctrl-Z` | 挂起前台进程组（`jobs` / `fg` / `bg` 恢复） |
| `Ctrl-D` | 空行时结束会话 |

这些都在 **tty 里实现**（`src/kernel/lineedit.ts`），不是改 shell —— 所以 `read` 之类的
读行程序也自动获得编辑能力，将来换 shell 也不用重写。

## 手机上：虚拟键盘与中文输入框

手机的软键盘有字母，但没有 Esc、没有 Tab、没有方向键、没有 Ctrl —— 而这些恰好是 shell
的全部。再加上手机输入法经常**根本够不到** xterm 藏起来的那个 textarea，中文就无处可去。
工具栏上的两个按钮补上这两块：

**`⌨ 键盘`** —— 终端下方弹出一排键，直接把转义序列写进 tty，和真键盘没有区别：

| 行 | 键 |
|---|---|
| 主行 | `Esc` `Tab` `^C` `^D` `←` `↑` `↓` `→` `⌫` `Fn` |
| `Fn` 展开 | `^Z` `^L` `^A` `^E` `^U` `^K` `^R` `^W` `^P` `^N`、`Home` `End` `Del` `Ins` `PgUp` `PgDn`、`F1`–`F12`、`\| & ~ $ \` / - _ = + * ? ( ) [ ] { } < > # @ ! % " ' ; :` |

`Fn` 面板超过屏幕高度时自己滚动（`46vh`），不会把终端挤没。按屏幕宽度自动折行，所以
360px 的窄屏也不会藏键。粗指针设备（手机、平板）**默认打开**，桌面默认关闭，选择记在
`localStorage` 里。

**`中`** —— 一个普通的 `<textarea>`，手机自带输入法在**里面**正常合成，敲完回车把整段
文字交给内核（`Tty.paste`），不是逐键模拟：

- `Enter` 发送并回车；`Shift+Enter` 只插到当前行、不执行
- `发送 ⏎` / `插入` 两个按钮，手机上不用找回车键；输入框空着点「发送」就是**单纯按回车**
- 粘贴多行文本会按行执行（`Tty.paste` 按 `\n` 切开，一行一行喂给行编辑器）
- 发送后输入框自动清空、**焦点留在框里**（否则手机键盘会收起来，每发一句都要重新点）

两个面板都占用 `#body` 的 `bottom`（`--dock-h`），打开后终端 `fit` 一次变矮，而不是被盖住。
所有按键走 `pointerdown` + `preventDefault`，所以点虚拟键不会把焦点从终端或输入框抢走 ——
这一点在手机上不是锦上添花：焦点一跑，软键盘就合上了。工具栏的按钮同理。

内核侧的改动只有两处：`LineEditor.insertText()`（整串插入、只重绘一次）和
`Tty.paste()`（cooked 走行编辑器，raw 直接进队列，且**不把正文里的 `\x03` 当信号**——
粘贴一段带控制字符的文本不该杀掉正在读它的程序）。

## 现在能做什么

- ✅ 交互式 shell（dash），带提示符、回显、退格、`^C`、`^D`
- ✅ **作业控制**：`&`、`jobs`、`^Z`、`fg %n`、`bg %n`、`kill %n` —— 真的进程组、真的 `WIFSTOPPED`
- ✅ 行编辑：光标移动、词操作、历史（含持久化）、`Ctrl-R` 搜索、Tab 补全
- ✅ `stty`：`-echo`/`echo`/`raw`/`sane`/`size` 真的改变内核 tty 状态（经 `/proc/tty/*` 控制面）
- ✅ 自愈：进程焊死会被看门狗回收，终端会话自动重启（不会留下死终端）
- ✅ 内核异常隔离：单个 syscall 抛异常不再拖垮整个系统
- ✅ 管道、重定向、`&&`/`||`/`;`、`$?`、变量展开、通配符（由 dash 提供）
- ✅ `cd`/`pwd`/`exit` 等内建
- ✅ 多进程：每个命令一个 Worker，`sh -c` 分叉
- ✅ coreutils：`ls cat cp rm mkdir rmdir echo grep head tail wc sort tee touch stat sha1sum xargs`
- ✅ 进程工具：`ps`（内核进程表）、`kill`（经 `/proc/kill` 发信号）
- ✅ 文本工具：`grep -ivnclq`、`sed -n`（s///、地址、范围）、`sort -rnu`、`cut -d/-c`、
  `uniq -cdu`、`tr -ds`、`diff`、`head/tail/wc`
- ✅ 文件工具：`ls -la`（长格式）、`cp mv rm mkdir rmdir touch stat`、`du`、`df`、
  `basename dirname realpath`、`md5sum sha1sum`
- ✅ 实用工具：`env which date time sleep seq id whoami uname hostname tty uptime stty clear reset help`
- ✅ 身份：`su`（切 root，口令来自 `/etc/shadow`）、`passwd`（改口令，非 root 需验旧口令）
- ✅ `uname -a` → `Browsix browsix 1.0-amethyst-<提交> <提交时间> wasm/js Browsix-Reborn`
  （`-s -n -r -v -m -o` 单独可用；值由构建时生成的 `/etc/browsix-release` 提供）
- ✅ **C 程序**：`hello-c`、`cat-c` 由 Emscripten 编成 JS 后作为普通进程运行（见下节）
- ✅ **上传文件**：把本机文件拖进终端（或点「上传」），落到 shell 的当前目录
- ✅ **持久存储**：写进文件系统的内容存在 IndexedDB 里，刷新后还在（顶栏「清空存储」可重置）
- ✅ **文件树**：终端右侧实时显示目录结构，点击目录展开、点击文件把路径打进命令行
- ✅ 大文件管道字节精确（561294 字节经 1 跳、2 跳管道后仍然一致）
- ✅ 前台任务 `^C` 中断，退出码 127/130/141 正确

## 持久存储

写进文件系统的内容会**自动保存到 IndexedDB**，刷新页面后原样恢复：

```
# echo hello > /home/browsix/keep.txt
（等 1.5 秒，后台快照）
（刷新）
# cat /home/browsix/keep.txt
hello
```

- 保存的是**合并视图里除 `/usr` `/bin` `/boot` `/dev` `/proc` 之外**的部分——
  这些是只读系统树，7 MB 左右，没必要每次都快照。
- 两条通道：
  - **localStorage 同步镜像**：写操作完成后 ~25 ms 落盘（节流 100 ms）。
    刷新是异步的，IndexedDB 在 `pagehide` 里根本来不及写完，所以"写完立刻刷新"
    靠的是这一条。
  - **IndexedDB**：400 ms 防抖的完整快照。
  - 启动时比较两边的时间戳，**取较新的那个**恢复，不会用旧快照覆盖新内容。
- 写操作包括阻塞式 syscall：wasm 程序不经过异步 syscall 派发，之前不会标记
  dirty，导致"只跑过 C 程序"的会话什么都存不下来——现在同步表里也会标记。
- 顶栏「清空存储」删掉快照并重新加载，相当于恢复出厂。
- 实现见 `src/kernel/persist.ts`；没用 BrowserFS 自带的 IndexedDB 文件系统，
  那个在 0.5.15 这个 fork 上 `initialize()` 会炸。

已知小毛病：恢复时 BrowserFS 的同步 XHR 层偶尔抛一次
`value is out of bounds`（它去只读层探测一个只存在于可写层的路径），
不影响恢复结果，测试里对这条消息做了豁免。

## 文件树

终端右侧常驻一个目录树（顶栏「文件树」按钮可隐藏，状态记在 localStorage）：

- 目录前面有 `▸/▾`，点一下展开/折叠；只读系统树（`/usr/bin` 之类）不展开就不会去读
- 文件右侧显示大小，**单击预览**（面板底部，文本最多 400 行，二进制会提示不预览），
  **双击**把完整路径打进命令行
- 每秒轮询一次，`mkdir`/`touch`/上传/持久化恢复出来的文件都会自动出现
- `overlay` 内部的 `.deletedFiles.log` 会被隐藏

## 上传文件

把文件**拖进终端窗口**，或者点顶栏的「上传」按钮。文件会写进 shell 的**当前目录**
（`pwd` 指向哪里就放到哪里），并打印完整路径：

```
# cd /home/browsix
已上传 /home/browsix/up.txt  (13 字节)
上传结束，可以 cat / 运行它了
# ls -l up.txt
-rw-r--r--  1 browsix browsix      13 2026-11-22 10:13 up.txt
```

- 可以一次拖多个文件；单个文件上限 16 MB（可写层是内存，太大没意义）。
- 二进制文件按字节写入，不会被当成文本损坏。
- 上传内容**不会持久化**（刷新即失），和 `echo > file` 写到可写层是同一件事。

## 写 C/C++ 程序（详细文档：[docs/PORTING.md](docs/PORTING.md)）

系统里没有编译器，但**可以跑用 C 编译出来的程序**：C 被编译成 JavaScript，
作为普通进程进内核。现有的 `hello-c`、`cat-c` 就是 `src/c/*.c` 编出来的。

```bash
# 一次性装工具链（~350 MB）
git clone --depth 1 https://github.com/emscripten-core/emsdk ~/emsdk
cd ~/emsdk && ./emsdk install latest && ./emsdk activate latest

cd browsix-posix
cat > src/c/echo2.c <<'EOF'
#include <stdio.h>
int main(int argc, char **argv) {
    for (int i = 1; i < argc; i++) printf("%s%s", i > 1 ? " " : "", argv[i]);
    printf("\n");
    return 0;
}
EOF
npm run build        # → dist/fs/usr/bin/echo2
```

构建时 `scripts/build-c.mjs` 做的事：

1. `emcc -sWASM=0`：C → **wasm2js 输出的 JavaScript**（不是 wasm，这个内核跑 wasm 要过 `ld.js`，
   那条路没验证过；JS 是确定能跑的）。
2. 把模块的 `new ArrayBuffer(N)` 换成 `SharedArrayBuffer`，于是 C 里的每个指针
   都是内核能直接读写的偏移量。
3. 把 WASI / Emscripten 的 syscall 进口（`fd_read`、`fd_write`、`syscall_openat` …）
   换成 `src/runtime/browsix-wasi.js` 里的实现，它们走内核的**同步 syscall 通道**
   （`personality(PER_BLOCKING)` + `Atomics.wait`）。
4. 拼上主机层，生成一个自包含的可执行文件。

所以 `printf()` 是**真的阻塞**到内核把字节写进 tty 才返回 —— 这是可以用普通 C 写程序的原因，
不需要 callback 化，也不需要 asyncify。

命名冲突时加 `-c`：`cat.c` 编出来是 `cat-c`，因为手写的 JS `cat` 更完整（大文件、错误文案）。

### 真 WebAssembly

同一份 C 源码还会编一份真 wasm（`hello-w`、`cat-w`）：

| | 文件大小 | 启动 |
|---|---|---|
| `hello-c`（wasm2js） | 84 KB | ~18 ms |
| `hello-w`（真 wasm） | 17 KB | ~13 ms |
| `cat-c`（wasm2js） | 237 KB | — |
| `cat-w`（真 wasm） | 30 KB | — |

做法：`emcc -sSTANDALONE_WASM -sIMPORTED_MEMORY` 出一个导入 `wasi_snapshot_preview1`
的 `.wasm`，`src/runtime/wasm-host.js` 用 `WebAssembly.Instance` 实例化它，
WASI 函数照旧落到底层同步 syscall。模块内存是**私有**的，所以每次 syscall 用
64 KiB SharedArrayBuffer 做中转 —— 想要零拷贝就得用 shared memory 导入，
那要求整个 sysroot 用 atomics 重编（`-pthread`），代价大于收益。

### 编一个自己的 C 程序

两种方式，都在宿主机上编，产物是系统里的普通可执行文件：

```bash
npm run cc -- hello.c        # 真 WebAssembly（wasi-sdk）
npm run cc-js -- hello.c     # Emscripten wasm2js，产物是 JavaScript
```

两者都会落到 `dist/fs/usr/bin/` 并登记进 `index.json`，**刷新页面**后直接运行。
重名会自动加后缀（`-w` / `-js`），`-o NAME` 可以指定名字。

| | `npm run cc`（wasm） | `npm run cc-js`（JS） |
|---|---|---|
| 产物大小（demo.c） | 55 KB（32 KB wasm） | 237 KB |
| 启动 | ~29 ms | ~20–30 ms（持平，瓶颈是进程创建） |
| 文件 I/O | 走 WASI `path_open` | 走 Emscripten syscall 层 |
| 依赖 | wasi-sdk | emscripten |

启动时间两者差不多，因为真正的成本是 fork/worker，不是解析。
选 wasm 的理由是体积小、内存模型干净；选 JS 的理由是 Emscripten 的 libc 更完整
（例如 `getaddrinfo`、部分 locale 行为）。

### C 工具（真 wasm，带文件 I/O）

`src/c/*.c` 里有 13 个用 **wasi-sdk** 编译的工具，装成 `<name>-w`：

| 工具 | wasm 大小 | JS 版 |
|---|---|---|
| `true-w` / `false-w` | 233 B | — |
| `hello-w` | 27 KB | 84 KB |
| `cat-w` | 32 KB | 3 KB（但依赖 563 KB 的 node 运行时） |
| `wc-w` `head-w` `tail-w` `cut-w` `tr-w` `seq-w` | 28–37 KB | — |
| `sort-w` `uniq-w` `cut-w` | 36–47 KB | — |
| `grep-w` | 88 KB（含 POSIX regex） | — |

装 wasi-sdk（我用的是 34.0，国内网络记得走镜像）：

```bash
curl -L -o wasi-sdk.tar.gz \
  https://down.mxw.xx.kg/https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-34/wasi-sdk-34.0-x86_64-linux.tar.gz
tar xzf wasi-sdk.tar.gz -C ../toolchain
npm run build      # 自动找 ../toolchain/wasi-sdk-*/bin/clang，或用 WASI_SDK= 指定
```

构建时 `scripts/build-wasm.mjs` 用 `clang --sysroot=.../wasi-sysroot -Os
-Wl,--strip-all` 编译，把 `.wasm` 以 base64 内联进 `src/runtime/wasm-host.js`，
生成一个自包含的可执行文件。与 JS 版的行为一致性由 `npm test` 的 `cwasm`
套件保证（同一个命令跑两遍，用 `diff` 比对输出）。

wasi-libc 的两个坑（都已在主机层处理）：i64 参数是 **BigInt**（不是拆成两个
i32），以及 `_start` 可能直接 return 而不调用 `proc_exit` —— 不补这一步，
shell 会一直等一个已经跑完的子进程。

**限制**（都是真的，不是 TODO 措辞）：

- 不能 `fork()`：同步 syscall 表里没有它（fork 要复制 JS 栈，只有 emterpreter 做得到）。
- 没有 `dlopen`/线程；`socket` 只有异步版本，C 里用不了。
- 软链接可用（WASI `path_symlink`/`path_readlink`），但 `chmod`/`chown` 没有 WASI 导入，
  只有 JS 用户态能改权限位。
- 堆固定 16 MiB，`-sALLOW_MEMORY_GROWTH=0`（共享内存不能长大）。
- 一个程序 = 一个 worker，启动约 30 ms，`main` 返回后进程退出。

## 完整的 sh 规划

当前 dash 的脚本语义已经实测 26/27 通过，但「完整」还差交互层（历史/行编辑/补全）、
termios/信号语义、作业控制（`^Z`/`fg`/`bg`）和十来个用户态工具。
详见 [docs/PLAN-SH.md](docs/PLAN-SH.md)，能力基线用 `npm run audit` 复现。

接下来的工作见 [docs/TODO.md](docs/TODO.md)，演示脚本见 [docs/DEMO.md](docs/DEMO.md)，全部命令见 [docs/TOOLS.md](docs/TOOLS.md)，自己写 C/C++ 程序见 [docs/PORTING.md](docs/PORTING.md)。

自己写 C/C++ 程序请看 [docs/PORTING.md](docs/PORTING.md)。

## 还不能做什么（下一步）

- ❌ **持久化**：可写层是内存，刷新即失。试过 `OverlayFS(IndexedDB, XHR)`，这个 browserfs fork
  上初始化会抛 `_this.init is not a function`，已回退；改自写镜像层是下一步

- ⚠️ **嵌套 shell 里没有作业控制**：`sh` 进去后 dash 会提示
  `can't access tty; job control turned off`（命令和 `exit` 都正常）
- ⚠️ **`trap` 永不触发**：预编译 dash 的 `sigaction` 是空桩（见 PLAN-SH K14）
- ⚠️ **在 shell 自己的终端上 `stty raw`** 会让 dash 失去行缓冲（真实终端同样如此；
  raw 模式是留给前台程序如 `vim`/`less` 的）
- ⚠️ **node 程序的 `process.stdout.isTTY`** 仍是 false（browser-node 的 tty_wrap 是空类）
- ⚠️ **硬链接不可用**：`ln` 不带 `-s` 会说明原因并以 2 退出（两个名字共用一个 inode
  是底层字节存储表达不了的事）；软链接 `ln -s` 完全可用
- ⚠️ 内核通过**伪文件**暴露能力（`/proc/tty/*`、`/proc/ps`、`/proc/kill`），
  而不是 ioctl(2) —— 因为预编译的 browser-node 里 ioctl/tty 都是空桩。这是有意的过渡 ABI。
- ℹ️ `/dev` 与 `/proc` 是**内核合成**的目录（`ls /dev` 能看到 `null`/`zero`/`tty`…，
  `ls -l` 显示 `crw-rw-rw-` 与 major,minor），它们不在只读 XHR 文件系统里。
- ✅ **全屏程序**：`nano`、`less`/`more`、`tetris`、`snake`、`gomoku` 都是真 wasm，raw 模式、`TIOCGWINSZ`、`select` 超时全部走通了；`top` 是本项目自己的 JS 实现
- ❌ **wasm 程序**：`/usr/bin/ld` 依赖同步系统调用路径；`Atomics.wake` 已修（改为 `notify`），但尚未端到端验证
- ❌ **SIGPIPE 语义**：目前以退出码 141 近似，而非真信号
- ⚠️ 移动端**真机**未验证：虚拟键盘/中文输入框的逻辑有 32 项自动化测试覆盖，
  但 iOS/Android 的实际软键盘行为（尤其是输入法合成与 `pointerdown` 焦点）只能在真机上确认

---

## 版本与代号

1.1 的代号是 **Armor**（1.0 是 **Amethyst**），之后按 [docs/VERSIONS.md](docs/VERSIONS.md) 的顺序推进：
Armor → Acacia → Armadillo → Arrow。代号只出现在版本字符串和登录横幅，产品名始终是 DSIX。

## 复现与调试

```bash
npm run build && npm run serve
node test/demo.mjs          # 生成 test/demo.png
node test/interactive.mjs   # 9 项交互断言
node test/pipes.mjs         # 管道字节数
node test/coreutils.mjs     # cat/head/yes/错误文案
```

内核侧调试：在页面里设 `window.__TTY_DEBUG = true` 可打印 tty 的读写轨迹
（`[tty] read pending` / `[tty] line committed` / `[tty] write`）。

---

## 许可

DSIX 以 **[GPL-3.0-or-later](LICENSE)** 发布。

镜像里带着几个第三方的完整程序（GNU nano、cmatrix 是 GPL-3.0-or-later，
bsd-games 是 BSD，MicroPython 与 ncurses 是 MIT 类），它们各自保持自己的许可，
逐项声明、源码获取方式和 BSD 第 4 条的例外都写在 **[THIRD-PARTY.md](THIRD-PARTY.md)**。

GPL 的源码义务是现成的：`scripts/fetch-*.mjs` 按钉死的版本/commit 拉上游源码，
我们的改动以 patch 形式放在 `vendor/` 下，跑一遍
`node scripts/fetch-nano.mjs && node scripts/fetch-games.mjs && npm run build`
就能得到完整的对应源码与二进制。

## 上游

- 内核、`browser-node`、dash/ld 预编译产物来自
  [plasma-umass/browsix](https://github.com/plasma-umass/browsix)（MIT / ISC），
  固定在 `04f0830`，`upstream/` 保持原样未改动。
- 我们新增/修改的文件见上面的表格；`src/kernel/tty.ts` 为原创。
