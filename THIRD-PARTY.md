# 第三方组件与许可

DSIX 本身以 **GPL-3.0-or-later** 发布（见 [LICENSE](LICENSE)）。下面列出仓库里、
以及构建出来的镜像里出现的第三方代码，以及它们各自的许可。GPL 只覆盖我们自己的
代码；第三方部分保持各自许可，这一页就是那些声明。

## 一、链进同一个二进制的

`vendor/wasi-compat/` 里的终端垫片（termios、ioctl、getcwd、BSD 头文件……）是
DSIX 自己的代码，会**静态链接进每一个 wasm 程序**。因此每个这样的二进制是
「第三方程序 + DSIX 垫片」的组合体，整体按 GPL-3.0-or-later 分发——前提是第三方
部分本身与 GPLv3 兼容，下面这些都是。

| 组件 | 版本 | 许可 | 从哪来 |
|---|---|---|---|
| ncurses | 6.4 | MIT 类（X11 式） | `scripts/fetch-nano.mjs` 克隆 |
| wasi-libc | wasi-sdk 34 自带 | Apache-2.0 WITH LLVM-exception + MIT | 工具链 |
| Emscripten 运行时（`dash.js` 等） | emsdk | MIT / UIUC | `scripts/build-c.mjs` |
| BrowserFS | 0.5.15（`browserfs-browsix-tmp`） | MIT | npm |
| Browsix 内核底座 | 0.9.2 | MIT | `vendor/browsix-package` |
| browser-node（Node.js 运行时） | — | MIT | `vendor/browsix-package` |
| dash / NetBSD ash | — | BSD-3-Clause | `vendor/browsix-package/src/dash.js` |
| node-binary-marshal | 0.4.x | ISC | npm |
| xterm.js + addon-fit | 5.5 / 0.10 | MIT | `web/vendor` |

## 二、作为独立程序分发的（聚合，各自许可）

镜像（`fs.data` / `toy.zip`）里这些是**各自独立的程序**，通过 DSIX 的 exec 启动，
彼此不链接。GPLv3 §5 允许这样聚合并保持各自许可。

| 程序 | 版本 | 许可 | 从哪来 | 我们的改动 |
|---|---|---|---|---|
| GNU less（也作为 `more`） | 668 | GPL-3.0-or-later **或** Less License（二选一） | `scripts/fetch-less.mjs`（Debian pool） | `vendor/less/less-dsix.patch`（去掉 setjmp：信号进不到 wasm，那段是死代码） |
| GNU nano | 8.7.1 | GPL-3.0-or-later | `scripts/fetch-nano.mjs`（nano-editor.org） | `vendor/nano/nano-wasi.patch`（一处 gnulib 桩） |
| cmatrix | 2.0 | GPL-3.0-or-later | `scripts/fetch-games.mjs`（GitHub） | `vendor/games/cmatrix-config.h`（手写 config.h） |
| 2048.c | 1.0.3 | MIT | `scripts/fetch-games.mjs`（GitHub） | 无 |
| Rogue | 5.4.4（bsd-games-non-free 2.17） | BSD-3-Clause | `vendor/src/bsdgames-nonfree_2.17.orig.tar.gz` | `vendor/rogue/rogue-dsix.patch`（shell escape 与一处 K&R 参数类型） |
| bsd-games | 2.17 | BSD-2/3-Clause（见下） | `vendor/src/bsdgames_2.17.orig.tar.gz` | `vendor/games/bsdgames-*.patch`（两处编译性修补） |
| MicroPython | 1.26 | MIT | `scripts/fetch-micropython.mjs` | 无（改动在 `vendor/micropython/`） |
| sysbench（cpu 测试） | 1.0.20 | GPL-2.0-**or-later** | `vendor/sysbench/sysbench.c`（单文件移植） | 去掉 Lua/线程/OLTP，只保留 cpu 测试；循环与输出格式逐字对齐。GPLv2+ 可以升到 v3，与本项目同协议 |

GPL 的源码义务怎么满足：`scripts/fetch-*.mjs` 按钉死的版本/commit 下载**未修改的
上游源码**，我们对它们的修改以 patch 形式放在 `vendor/` 下。拿到本仓库的人跑一遍
`node scripts/fetch-nano.mjs && node scripts/fetch-games.mjs && npm run build`
就同时得到完整对应源码和二进制。

### bsd-games 里那个 BSD-4 广告条款

bsd-games 2.17 的 327 个 `.c` 文件里有 **17 个**带 BSD 第 4 条（"All advertising
materials must display the following acknowledgement"）。这个条款与 GPL 相冲突，
所以这些文件**不能**作为 GPL 作品的一部分。

在我们实际分发的东西里只有一处受影响：

- **`wargames`**（`wargames/wargames`，纯 shell 脚本）——单独一个程序，不链接任何
  DSIX 代码，作为「聚合」分发，保留其版权与致谢条款。**它不属于本项目，也不受
  GPL-3.0 覆盖**；想完全回避这个条款，删掉 `scripts/build-bsdgames.mjs` 里
  `SCRIPTS` 的那一项即可。
- `caesar/rot13.in` 同样带广告条款，但我们只编译 `caesar/caesar.c`（BSD-3），
  这个文件既不构建也不分发。

其余 15 个带该条款的文件属于 adventure、dm、robots、dab 等**我们没有编译**的游戏，
它们只存在于 `vendor/src/` 的原始 tarball 里（那是上游源码的完整副本，按上游许可
保存，不是本项目的代码）。

## 三、只用于开发/构建的

| 组件 | 许可 | 说明 |
|---|---|---|
| esbuild | MIT | 打包内核 |
| Playwright | Apache-2.0 | 端到端测试，不随仓库分发（用本机全局安装） |
| emsdk / wasi-sdk 工具链 | MIT / Apache-2.0 | `toolchain/`、`upstream/` 都不入库 |

## 四、GPL-3.0 下你的义务

1. 分发本项目的二进制（`fs.data`、`site.zip`、`toy.zip`）时，必须同时提供
   **对应源码**——指向本仓库即可。
2. 保留上面第一、二节里所有第三方的版权声明与免责声明（本文件就是为此存在）。
3. 你修改后分发，同样要按 GPL-3.0 提供修改后的源码。

GPL 没有 AGPL 第 13 条那种「网络服务也必须开源」的要求：只在网页上提供访问、
不分发副本，不触发源码义务。但本项目自己就是靠分发 `fs.data` 运行的，所以
把它发布出去时，源码链接请一并给出。
