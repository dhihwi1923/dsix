# 接下来做什么

> 写给"上下文被压缩之后的我"。先读这一页，再动手。

## 0. 一分钟状态

- 仓库：`/home/server/dsh-workspace/browsix-posix`，最新提交见 `git log -1`
- 系统：浏览器里的 POSIX（JS 内核 + dash + 47 个工具），**24 个测试套件全绿**
- 参赛形态：B 站 TOY 平台（`/toy/<slug>/` 子路径、严格上传规则）**或** 自有站点 `br.dhihwi1923.qzz.io`（有 COOP/COEP，完整功能）
- 提交物：`npm run build` 自动产出 `dist-toy/` + `toy.zip`（8.1 MB，index.html 8 KB）
- 现状一句话：**沙箱里 shell / 管道 / 全部 JS 工具可用；C/wasm 程序需要 SAB，沙箱里不可用**

## 1. 速查

```bash
npm run serve          # 开发服务器 :8099（前端 + 完整模式）
npm run build          # 构建 dist/ + fs.data + dist-toy/ + toy.zip
npm test               # 快速子集，~56 秒（login/interactive/pipes/tools/signals/newtools/toy）
npm run test:all       # 全部 24 个套件，~4 分钟（2 路并行）
npm run cc -- x.c      # 编 C → wasi-sdk 真 wasm（需要 SAB）
npm run cc-js -- x.c   # 编 C → Emscripten wasm2js（也需要 SAB）
npm run pack:toy       # 只重新打包提交物
```

页面参数：`?user=NAME` 自动登录并跳过落地页；`?skip=1` 只跳过落地页。

## 2. 架构速查（别再重新发现）

| 东西 | 在哪 / 是什么 |
|---|---|
| 内核 | `src/kernel/kernel.ts`（~3700 行），单线程主页面 |
| 进程 | 每个进程一个 Web Worker（blob URL） |
| shell | dash，**2016 年的 emterpreter 构建**（`vendor/`），fork = 复制解释器堆 |
| JS 运行时 | browser-node（`scripts/patch-node.mjs` 打 7 个补丁） |
| 文件系统 | `dist/fs.data`（stored ZIP，183 条目，7.0 MB）→ BrowserFS `ZipFS` + InMemory overlay |
| 挂载 | `BootZip('./fs.data')`（`src/kernel/kernel.ts`），全部相对路径 |
| 能力检测 | `web/terminal.js` 算 `caps`，写 `/etc/browsix-caps`，`caps` 命令读它 |
| 落地页 | `web/index.html` 的 `#landing`，`web/terminal.js` 的 `wireLanding()` |
| 演示 | `src/bin/tour.js`（`tour` 命令） |
| 测试 | `test/*.mjs`，`scripts/test-all.mjs` 并行跑，端口 8110+ |

**沙箱模式（无 SAB）实测结论**：内核启动、login、dash、管道、所有 JS 工具都正常；`hello-w`/`hello-c` 报
`needs SharedArrayBuffer` 后退出。原因：wasm 宿主用 `Atomics.wait` 阻塞；dash 用 emterpreter 的
`EmterpreterAsync` 挂起，不需要 SAB。

## 3. 待办

### P0 — 参赛前必须做

**P0-1 真机验证（阻塞：没有 TOY 权限）**

申请到权限后第一件事，用 `dist-toy` 在真容器里确认：

- [ ] blob Worker 能创建（browser-node 的进程模型依赖它）
- [ ] 7 MB `fs.data` 能下载/解码（低端机 < 5 s？）
- [ ] 键盘输入、中文输入法、粘贴
- [ ] 手机竖屏布局（树默认关闭、工具栏不溢出）
- [ ] `caps` 报告和预期一致

验收：在 TOY 里能登录、跑 `tour`、`vi` 保存文件。

---

**P0-2 静默日志模式**

现在内核有 78 处 `console.log`，大多是 `TODO:` 噪声，DevTools 里很脏。

- 方案：`web/terminal.js` 启动时若 `!params.has('debug')`，把 `console.log/info` 换成空函数，保留 `console.error`/`warn`
- 文件：`web/terminal.js`
- 验收：默认打开控制台只剩错误；`?debug=1` 恢复全部

估计：10 分钟。

---

**P0-3 演示视频**

- 脚本已写好：`docs/DEMO.md`（3 分钟，含台词和"不要做的事"）
- 还缺：录屏、封面图、B 站简介文案
- 注意：不要在沙箱环境演示 wasm 程序；不要在视频里声称能跑 Linux 二进制

---

**P0-4 介绍页「下次不显示」（✅ 已做）**

- 复选框 `#landing-never` 在「进入终端」下面；勾选后再进入，把 `browsix.landing.skip=1` 写进 localStorage
- 下次访问直接进终端（终端照常在后台启动，不额外花时间）
- 找回方式两条：工具栏新加的「关于」按钮；或地址后加 `?landing=1`（`#landing` 也行），强制显示并清掉记忆
- 「清空存储」只清文件，不动这个键——否则每次清存储都要重新看一遍介绍
- 沙箱里 localStorage 被禁时静默降级：每次都显示
- 测试：`test/toy.mjs` 末尾 4 项（记住选择 / 再访问跳过 / 关于按钮 / `?landing=1`）

---

### P1 — 系统功能（规划已完成，未开工）

**P1-1 串口标签 0 + `/dev/ttyS0`**

目标：标签栏默认有 0 和 1，标签 0 是只读的内核日志视图。

- 内核启动 / 进程创建退出 / 看门狗 / 持久化事件写进 64 KB 环形缓冲
- `/dev/ttyS0` 可读（`cat /dev/ttyS0` 看到滚动日志），写入忽略
- 前端标签 0 用一个独立的只读 xterm 渲染这个缓冲
- 顺带把 `console.log` 导到这里（配合 P0-2）

涉及：`src/kernel/kernel.ts`（日志环 + 设备节点）、`src/kernel/vfs.ts`（`/dev` 树）、`web/terminal.js`（标签栏 + 第二个 xterm）

验收：开机后标签 0 能看到 `task 1 (login) started`；`cat /dev/ttyS0` 在 tty1 里也能读到。

估计：1.5 天（A 阶段标签栏 + B 阶段串口）。

---

**P1-2 多虚拟控制台（标签 2..N）**

目标：`+` 新建控制台，每个起独立 login，互不干扰（不同 cwd、不同前台进程）。

- `Kernel.consoles: Tty[]`，`Task.console` 记录控制终端
- `/dev/tty` 解析成"调用者的控制台"；`/dev/tty1..tty8` 固定节点；`/proc/ttyN/*`
- `ttyShellPid`/`ttyFgPid`/`pgid` 从内核下移到每个 Tty
- 前端：每个 console 一个 xterm，切换只显示/隐藏；尺寸按 console 记

风险：作业控制（`^C`/`^Z`/`fg`）依赖 `ttyFgPid`，改完要过 `jobs` 套件；`stty`/`reset`/`su`/`login` 都要改用"调用者的 tty"。

验收：tty1 里 `cd /tmp` 后，tty2 的 `pwd` 仍是 `/`；tty1 的 `sleep 30` 不影响 tty2 输入。

估计：3–5 天。

---

### P2 — 技术债 / 增强

**P2-1 emterpreter 探针（决定 C 程序能否进沙箱）**

背景：emterpreter 在 Emscripten 3.1 被删除；dash 用的是 2016 年的老构建。如果换回老工具链（emsdk 2.0.34），C 程序就能：

- 无 SAB 也能跑（`EmterpreterAsync.handle` 挂起，不用 `Atomics.wait`）
- 拿到**真 fork**（复制堆，和 dash 同一套协议）

做法：

1. 装 emsdk 2.0.34（约 1–2 GB，与现有 7.0.1 并存）
2. 写一个最小 C 程序：`open` / `read` / `write` / `fork`
3. 新增宿主 `src/runtime/emterpret-host.js`，按 dash 的协议接 `EmterpreterAsync.handle(resume => syscallAsync(...))`
4. 在**无 SAB** 页面里跑通 → 这条路成立

产物要带标记（`// __BROWSIX_HOST__: emterpret`），kernel 按标记选宿主，现有 wasm2js 产物不受影响。

验收：沙箱页里 `cat /etc/hostname`（C 版）能输出，`fork` 返回 0/pid 且子进程继承变量。

估计：探针 1 天；全量迁移 1 天。

---

**P2-2 fork 语义补完（JS 模拟版）**

- [ ] 无 shebang 的 `.js` 脚本也能被 fork（现在要求第一行 `#!/usr/bin/env node`）
- [ ] 继承 fd 3+（现在只传 stdio 0/1/2）
- [ ] `fork.waitpid` 支持指定 timeout

文件：`scripts/patch-node.mjs`（`modFork`）

---

**P2-3 补测试**

- [ ] `test/cwasm.mjs` 覆盖 `opendir`/`readdir`（现在只测了 write/read）
- [ ] C++ `--exceptions` 的 try/catch（现在只在手工验证过）
- [ ] `more` / `less` 分页器（现在没有自动化）
- [ ] `tar`（还没实现，见"已否决"）

---

### P3 — 已否决 / 不做

| 想法 | 结论 |
|---|---|
| 换成 bash | **不做**。bash 的 fork 依赖更重，emterpreter 已被删除，工具链得回到 1.38；交互层面 dash 足够，差异只在脚本语法（数组、`[[`） |
| 桌面 / 窗口管理器 | 不做。v86 类作品的主场，追不上，且会把"轻"变成"半成品" |
| `tar` | 暂缓。写二进制时 JS 字符串会按 UTF-8 编码，字节会坏；需要内核先支持二进制写 |
| 声称能跑 Linux 二进制 | 绝对不要。不能跑，那是 v86/Toy Linux 的卖点 |

## 4. 坑清单（踩过的，别再踩）

| 坑 | 说明 |
|---|---|
| browser-node 的 `*Sync` fs 全坏 | 一律用异步 `fs.readFile`/`writeFile` |
| `new Buffer(str, 'utf8')` 是桩 | 用 `new Buffer(len)` + `writeUInt8` 逐字节填 |
| 写完立刻 `process.exit()` 会丢输出 | 在 write 回调里退出 |
| 工具"自然结束"可能不退出 | 显式 `process.exit`；否则 `cal \| head -2` 会挂住 shell |
| tty 的 raw 模式曾重复投递按键 | 已修（`tty.ts` 的 `inputByte`），别改回去 |
| 测试里"数提示符行"是错的 | 终端原地重写当前行，行数不变；判断"最后一行是提示符" |
| 测试端口 | 套件用 8110+，8099 是开发服务器，8100 是沙箱用的普通静态服务器 |
| `npm run build` 会清空 `dist/` | `cc` 编出来的程序要重编（`cc` 会自动重新打包 `fs.data`） |
| 沙箱页的旧副本 | `.scratch/site/toy/demo` 是手动拷的，改完要重新 `cp` |
| 落地页会吞按键 | 只拦 Enter；`?user=`/`?skip=1` 直接跳终端 |

## 5. 文档索引

| 文件 | 内容 |
|---|---|
| `README.md` | 总览、两种运行模式、命令表 |
| `docs/STATUS.md` | 沙箱适配的状态报告（含实测数据） |
| `docs/PORTING.md` | 怎么写/编 C 和 C++（含 `--exceptions`、opendir） |
| `docs/TOOLS.md` | 全部命令清单（从构建产物生成） |
| `docs/DEMO.md` | 3 分钟演示脚本 + 台词 |
| `docs/PLAN-SH.md` | shell 能力的详细计划与已知限制 |
