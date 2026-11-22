# 夜间自主工作小结（2026-11-21 22:00 – 23:10）

你说了「正确性优先，然后手感，自己看着办」。这个晚上按这个顺序推完了两档，
外加一批用户态工具。**每一档都以测试全绿为界，中途每个改动都提交了。**

打开 <http://127.0.0.1:8099/> 就能看到成品；`npm test` 可以一键复跑。

---

## 1. 正确性（M7）

| 项 | 做了什么 | 验证 |
|---|---|---|
| 内核异常隔离 | `doSyscall` / 消息处理全部包 try/catch；异常时给进程回 `-EIO` 而不是让内核主线程死掉 | `test/isolation.mjs`：注入一个必抛异常的 syscall，系统仍可用 |
| 焊死进程自愈 | 找到 `readonly RO=1; RO=2` 卡死的根因（dash 错误路径后在 `wait4` 上把 emterpreter 停住，进程 "Running" 但永不读终端）。加看门狗：前台进程有输入排队却无人读取 2.5s → 回收；UI 自动重启会话 | `test/watchdog.mjs` |
| EINTR | `^C` 让阻塞中的 `read(2)` 立即返回 `-EINTR`（之前只能等下一次输入） | `test/signals.mjs` |
| SIGWINCH | 窗口 resize 时通知前台进程与 shell | 已接线 |
| termios + `stty` | 新增 `/proc/tty/{echo,icanon,isig,size,pgrp}` 控制面；`stty -echo/echo/raw/sane/size/-a` 真的改变内核 tty 状态 | `test/termios.mjs` 8 项 |

顺带修掉一个**影响所有合成设备**的底层 bug：`new Buffer(arrayBuffer)` 在这个 browserfs
里是**复制**而不是共享内存，导致内核 `pread` 里「文件写 Buffer → 返回 abuf」的链路
对新设备全返回零字节。给合成文件加了 `fillBytes(Uint8Array)` 快路径绕开 Buffer。

## 2. 手感（M6）

行编辑器放在 **tty 里**（`src/kernel/lineedit.ts`，约 500 行），不动 dash —— 所以
`read` 之类读行程序也自动获得编辑能力，将来换 shell 不用重写。

- 光标：`←→ Home End`、`Ctrl-A/E`、按词 `Alt-B/F`
- 编辑：`Backspace Delete Ctrl-K/U/W`、`Alt-D`、行内插入
- 历史：`↑↓`、`Ctrl-R` 反向搜索、**localStorage 持久化**（刷新后还在）
- 补全：`Tab` 命令名（`/usr/bin` + 内建）与路径（目录补 `/`），多候选列出来
- `Ctrl-L` 清屏重绘；`^C` 放弃当前行；`^D` 空行结束会话

`test/editor.mjs` 14 项断言全过。截图见 `test/demo-editor.png`
（里面有 Tab 补全 `/etc/hos`→`/etc/hostname`、`ech`→`echo `、行中插入 `AC`→`ABC`、历史重放）。

编辑器实现里踩了两个坑，都记在 PLAN-SH §10：CSI 序列里 `'['` 本身落在 final-byte
区间导致方向键变成插字符；编辑器重绘污染"提示符"导致屏幕叠加成 `hheheahead…`。

## 3. 用户态（M9 大部分）

新增：`ps`（内核进程表）、`kill`（经 `/proc/kill` 发信号）、`env which date sleep seq tr
tail(重写) id whoami stty`。为了 `ps`/`kill` 新增内核伪文件 `/proc/ps`、`/proc/kill`。

`test/tools.mjs` 12 项断言，包括「后台 `sleep 30 &` → `kill -9 <pid>` → 进程真的从内核表消失」。

## 4. 现在的测试矩阵

```
$ npm test
interactive   交互：提示符/回显/退格/^C/cd/pwd            ok
editor        行编辑：光标/词操作/历史/Tab 补全            ok  14 项
pipes         管道与重定向字节精确性                      ok
coreutils     coreutils 行为与错误文案                    ok
signals       信号：^C 打断 read、shell 存活              ok
isolation     内核异常隔离                               ok
watchdog      焊死进程回收与会话恢复                       ok
termios       termios：stty / 回显 / raw                ok
tools         用户态工具                                 ok  18 项
audit-shell   sh 能力审计                                ok  27/27
全部通过
```

`test/audit-shell.mjs` 从「26/27，1 项 HANG」变成 **27/27**（唯一那项靠看门狗自愈，
标记为 `OK*`）。

## 5. 试了但回退的

**IndexedDB 持久化**。想 `OverlayFS(IndexedDB, XmlHttpRequest)`，在这个 browserfs fork 上
初始化直接抛 `_this.init is not a function`，已回退到内存层并写进文档。
下一步建议自写「内存 FS + 脏文件定期镜像到 IndexedDB」，绕开 OverlayFS。

## 6. 补充（次日上午）：作业控制也做完了

早上补上 M8，**`^Z` / `jobs` / `fg %n` / `bg %n` / `kill %n` 全部是真语义**，
`test/jobs.mjs` 19 项断言全过：

```
# sleep 300 &
# sleep 300
^Z
[2] + Stopped                    sleep 300
# jobs
[2] + Stopped                    sleep 300
[1] - Running                    sleep 300
# ps
  PID  PPID  PGID  STAT     COMMAND
    1     0     1  waiting  /bin/sh -i
    2     1     2  running  /usr/bin/node /usr/bin/sleep 300
    3     1     3  stopped  /usr/bin/node /usr/bin/sleep 300
# bg %2
# fg %2
^C
# kill %1
[1] + Terminated                 sleep 300
```

关键发现：**比预估省得多**。预编译 dash 里 `kill`（含负数 pid = 进程组）和
`wait4`（含 options）本来就会把参数发给内核，只有 `setpgid`/`getpgrp` 是硬编码桩。
所以只改了一处 dash 补丁 + 内核补进程组/停止态。

三个必须踩准的细节（都写进 PLAN-SH §10 了）：
1. dash 编译期 `PROCINFO.pgid = 42`，而 `setjobctl()` 会 `while (tcgetpgrp() != getpgrp()) killpg(0,SIGTTIN)`。
   终端起始进程组必须是 42，否则 shell 在启动时把自己停掉。
2. 停止的子进程只能向 `wait(2)` 报告**一次**；否则 dash 用 `WNOHANG` 排空时会拿同一个
   stopped 子进程无限循环。
3. 被信号杀死的进程状态要按 POSIX 编码（低 7 位放信号号），否则 shell 会把
   `kill %1` 显示成 `Done(241)` 而不是 `Terminated`。

## 7. 明确没做
- **`trap` 仍然无效**（K14）：预编译 dash 的 `sigaction` 是空桩，要让它工作必须重编 dash。
- `sed`/`df`/`du` 未补。

## 8. 可以怎么验收

```bash
npm run build && npm run serve     # 然后开 http://127.0.0.1:8099/
npm test                           # 全绿
npm run audit                      # 27/27
```

上手建议按这个顺序敲（都能体现今晚的工作）：

```sh
sleep 300 &            # 后台任务
sleep 300              # 前台，然后 ^Z
^Z                     # → [2] + Stopped
jobs                   # → 列出 Stopped %2 与 Running %1
bg %2                  # 让 %2 转后台
fg %2                  # 拉回前台，^C 结束
kill %1                # → [1] + Terminated
↑                      # 历史
cat /etc/hos<Tab>      # 路径补全
ech<Tab>hello          # 命令补全
echo AC<←>B            # 行编辑 → ABC
ps                     # 内核进程表
sleep 30 &             # 后台任务
kill -9 $!             # 经 /proc/kill 终止
stty -echo             # 关闭回显（再敲 stty echo 恢复）
readonly RO=1; RO=2    # 触发已知的运行时焊死 → 看门狗回收并自动重启会话
```
