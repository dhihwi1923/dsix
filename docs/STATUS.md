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

## 已完成的改造

| 改动 | 目的 |
|---|---|
| `dist/fs.data`（stored ZIP）+ BrowserFS `ZipFS` | 上传物里没有无扩展名文件（会被白名单过滤），一个请求代替 ~150 个 |
| `BootZip('./fs.data')`、相对路径 | 能在 `/toy/<slug>/` 子路径下工作 |
| `scripts/pack-toy.mjs` | 生成 `dist-toy/` + `toy.zip`：index.html 在根目录、只含白名单后缀、自动检查 1 MB / 50 MB |
| 能力检测 + 沙箱提示 | 无 SAB 时启动横幅说明，新增 `caps` 命令 |
| wasm 宿主守卫 | 缺 SAB 时打印原因（原来是裸的 `Hangup`） |
| 落地页 | 一句话定位 + 1 秒开机 / 7 MB / 真管道 / 能跑自己的 C 程序 + 「进入终端」 |
| `tour` 命令 | 自动演示：系统信息 → /proc → 管道 → top → 编辑器 → C 程序 |
| `fork` 改进 | `waitpid(-1)`、`fork.kill()`、每次 fork 的索引、演示程序 |
| 测试提速 | `npm test` = 快速子集并行 ≈ **56 秒**；`npm run test:all` = 全部 |
| 手机布局 | 窄屏默认关掉文件树、落地页单列、工具栏可横向滚动 |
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
