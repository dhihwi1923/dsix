# 演示脚本（2–3 分钟）

给评审 / 视频用。左边是说的，右边是做的。

## 0:00 落地页

停在落地页 3 秒，让观众看清标题和那四行：

> **Browsix Reborn** — 一个用 JavaScript 写的 POSIX 系统，不是虚拟机。
> 1 秒开机 · 7 MB · 真管道 · 能跑自己的 C 程序

**台词**：不是虚拟机，没有系统镜像。内核、shell、编辑器、工具链全是代码，
跑在浏览器的一个标签页里。

## 0:10 进入终端

点「进入终端」，用 `browsix` 登录（无密码），出现 motd。

**台词**：开机一秒。每个进程是一个 Web Worker，管道和重定向走内核。

## 0:25 `tour`

```
tour
```

它自己跑完：系统信息 → `/proc` → 管道 → `top` → 写文件 → C 程序。

**台词**（挑重点）：`/proc` 是真的，`top` 读的是真实进程表；
管道两边是真进程，不是前端模拟。

## 0:55 编辑器

```
vi /tmp/hello.txt
i
hello from a browser
Esc
:wq
cat /tmp/hello.txt
```

**台词**：vi 是完整实现的模态编辑器，不是只读预览。

## 1:10 你自己的程序（这段是高潮）

在宿主机上：

```bash
npm run cc -- hello.c      # 或 npm run cc-js -- hello.c
```

产物直接进镜像；刷新页面后：

```
hello
```

**台词**：C 编译成 wasm，在浏览器里跑。改一行、重新编译、刷新，就能跑新版本。
系统里没有编译器——编译器在你自己机器上，产物喂给浏览器。

## 1:35 进程与 fork

```
BROWSIX_FORK=1 fork-demo
```

**台词**：`fork()` 在 JavaScript 里没有堆快照，所以子进程是"重新执行一遍程序"，
但 pid、waitpid、继承的 fd 都是真的。

## 1:50 收尾

```
uname -a
cat /etc/browsix-release
```

**台词**：整件事——内核、shell、40 多个工具、编辑器、编译器工具链——
是用 AI 写完的。它现在就在你的浏览器里。

---

## 备选镜头

- `top -b -n 1`：进程表
- `awk '{s+=$1} END{print s}'`：文本处理
- `pstree`：进程树
- `caps`：当前页面能力（评委问"为什么某些东西不能用"时用）
- `cat /proc/cpuinfo`：伪造但结构真实的 `/proc`

## 不要做的事

- 不要声称"能跑 Linux 二进制"——不能，那是 v86 那类项目的卖点
- 不要在沙箱环境演示 wasm 程序（没有 SharedArrayBuffer）
- 不要现场编译（`npm run cc` 需要宿主机工具链）；用预编译好的
