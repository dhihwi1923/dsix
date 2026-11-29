# 状态报告 — 沙箱版 / 参赛准备

## 一句话

系统现在**能在没有 COOP/COEP 的普通静态页面上启动**（也就是 TOY 的运行方式）：落地页 → 登录 → shell → 管道 → 所有 JavaScript 工具都能用；C/wasm 程序在那种环境下不可用，但会给出明确说明而不是静默挂掉。

## 关键发现

在**不带任何特殊响应头**的静态服务器上实测（`http://127.0.0.1:8100/toy/demo/`）：

```
crossOriginIsolated: false
SharedArrayBuffer:   undefined
```

即便如此：

- ✅ 内核启动、`browsix login:` 出现
- ✅ 登录进入 shell（dash 能在无 SAB 下运行）
- ✅ 管道、重定向、作业控制
- ✅ 全部 JavaScript 工具（cat/ls/vi/ed/awk/top/find/pgrep/…）
- ❌ wasm/C 程序（`hello-w`、`hello-c`）：`SharedArrayBuffer is not defined`

原因：wasm 程序要**同步**等待内核，同步等待只能靠 `Atomics.wait`，而它需要 SAB。

## 今天新增

| 改动 | 目的 |
|---|---|
| `/dev/ttyS0` + `src/kernel/klog.ts` | 64 KB 内核日志环；`head -3 /dev/ttyS0` 能读，字符设备 4,64 |
| 串口日志视图 | 第二个只读 xterm 显示同一份环；单控制台时标签栏整条隐藏，改用工具栏「串口」按钮切换（`?consoles=1` 仍走标签栏） |
| `$` / `#` | 按账号设 PS1：root `#`，普通用户 `$`（浏览器里 `getuid()` 恒为 0，不能靠它） |
| `neofetch` | 信息全部来自 `/proc`（version/uptime/meminfo/cpuinfo）+ `/usr/bin` 条目数 |
| `cal` 1752 | 儒略→格里高利切换，9 月 2 号后直接跳到 14 号 |
| 跑分（`docs/BENCH.md`） | wasm ≈ native（99.5%），wasm2js = 37%；emterpreter 已无法构建 |
| 多虚拟控制台 | 已实现（内核 + 前端），**默认隐藏**，`?consoles=1` 打开；每个标签一套 tty + shell + 作业控制 |
| 行编辑器重绘 | 改成按行列相对移动，长按方向键不再复制整行 |
| IME 桥 | fcitx 首次组合丢字时的兜底转发（等真机验证） |
| **GNU nano** | 真的 nano 8.7.1 + ncurses 6.4 编成 wasm；terminfo 编进库里，`^O`/`^X`/`^W` 都是原版行为 |
| **wasi 终端垫片** | `vendor/wasi-compat/`：termios、`ioctl(TIOCGWINSZ)`、sigaction、getcwd/realpath、mkstemp、getpwuid |
| **`poll_oneoff`** | 真实现了（stdin 用 FIONREAD，时钟订阅按时超时）。原来返回「永远没有事件」，方向键被 ncurses 拆成字母 |
| **`getcwd` 长度为 0** | 陷阱 183 用了 `byteLength`，而 `utf8ToBytes()` 返回普通数组 → 所有 wasm 程序的相对路径都按 `/` 解析 |
| **登录家目录** | 登录 shell 落在 `/home/<user>`（`$ENV` → `/etc/profile`），不再是 `/` |
| **GNU less / more** | less 668 编成 wasm（330 KB），`more` 是同一个二进制在 `argv[0]=more` 时的 more 模式；autotools 交叉编译，configure 的探测要链接 wasi 垫片，所以垫片被打成 `libdsixcompat.a` |
| **bsd-games** | 2.17 的精简移植：15 个程序 + `wargames` 脚本编成 wasm；`err.h`/`sys/cdefs.h`/`sys/param.h`/`sys/ttydefaults.h`/`sys/endian.h` 补在 `vendor/wasi-compat/` |
| **街机双件套** | `2048` 1.0.3 / `cmatrix` 2.0 编成 wasm（ttytris 和 tt 已删除，俄罗斯方块统一用 bsd-games 的 `tetris`）；小屏自动紧凑模式（12px 字体、无文件树、26px 工具栏），否则 `tetris` 会因为 40×23 的要求直接退出 |
| **键盘丢键** | 有的环境里 xterm 的 `onData` 根本不出数据（IME / 浏览器不发 textarea 的 input 事件），全屏程序就"收不到键盘"。`web/terminal.js` 现在默认挂一个 **keydown 兜底**：`keydown` 之后 30ms 内 xterm 没送来字节，就自己按 `key` 生成字节直接交给内核（可打印字符、Ctrl-字母、Enter/Tab/Backspace/Esc、方向键、Home/End/Delete/PgUp/PgDn、Shift-Tab）。中文输入框、落地页、别的标签页里的按键会被挡掉 |
| **^C 与备用屏幕** | 全屏程序被 `^C` 打死时会退出备用屏幕并复位 SGR，提示符不再粘在游戏画面上 |
| **`st_mode` 偏移** | `path_filestat_get` 读的是 `st_nlink`（16）而不是 `st_mode`（24），目录被当成普通文件 |

## 已完成的改造

| 改动 | 目的 |
|---|---|
| `dist/fs.data`（stored ZIP）+ BrowserFS `ZipFS` | 上传物里没有无扩展名文件（会被白名单过滤），一个请求代替 ~150 个 |
| `BootZip('./fs.data')`、相对路径 | 能在 `/toy/<slug>/` 子路径下工作 |
| `scripts/pack-toy.mjs` | 生成 `dist-toy/` + `toy.zip`：index.html 在根目录、只含白名单后缀、自动检查 1 MB / 50 MB |
| 能力检测 + 沙箱提示 | 无 SAB 时启动横幅说明，新增 `caps` 命令 |
| wasm 宿主守卫 | 缺 SAB 时打印原因（原来是裸的 `Hangup`） |
| 落地页 | 一句话定位 + 1 秒开机 / 14 MB / 真管道 / 能跑自己的 C 程序 + 「进入终端」 |
| `tour` 命令 | 自动演示：系统信息 → /proc → 管道 → top → 编辑器 → C 程序 |
| `fork` 改进 | `waitpid(-1)`、`fork.kill()`、每次 fork 的索引、演示程序 |
| 测试提速 | `npm test` = 快速子集并行 ≈ **56 秒**；`npm run test:all` = 全部 |
| 手机布局 | 窄屏默认关掉文件树、落地页单列、工具栏可横向滚动 |
| 虚拟键盘 | 终端下方一排功能键（Esc/Tab/方向/^C/^Z/F1-F12/符号），走 `Tty.input()`，和真键盘等价 |
| 中文输入框 | `<textarea>` 让手机输入法合成，回车把整段文字交给 `Tty.paste()`（不逐键模拟），可多行 |
| dock 让位 | 面板高度写进 `--dock-h`，终端缩到面板上沿再 `fit`，不会被盖住 |
| 装载进度 | 状态栏显示镜像下载百分比 |
| `test/toy.mjs` | 用普通静态服务器把 `dist-toy` 挂在 `/toy/demo/` 下回归 |

## 提交物

```
npm run build      # 构建 + dist/fs.data
npm run pack:toy   # dist-toy/ + toy.zip
```

- `toy.zip`：8.1 MB
- `index.html`：8 KB（限制 1 MB）
- 全部文件后缀在白名单内
- 路径全部相对

## 仍然存在的问题

1. **C/wasm 程序在沙箱里不可用**。要解决只有两条路：
   - dash 的 emterpreter 用 `emscripten_sleep` 轮询替代 `Atomics.wait`（评估 2–3 天）
   - 或者给 wasm 宿主加 Asyncify（更久）
2. **持久化在沙箱里失效**（无 localStorage/IndexedDB），界面已标注"刷新不丢"只在完整模式成立。
3. `newtools` / `busybox` 两个套件在并行负载下偶尔超时（单独跑稳定）。
4. 真机（B站 App WebView）未测——没有 TOY 权限。

## 建议的下一步

1. 申请 TOY 权限后，先用 `dist-toy` 做一次真机验证，确认 Worker / 7 MB 解码 / 输入法没问题
2. 根据真机结果决定是否投入 emterpreter-sleep（这是唯一能把 "跑自己的 C 程序" 带进沙箱的路）
3. 演示视频：落地页 → 进入 → `tour` → `vi` → 编译 C 程序（完整模式）
