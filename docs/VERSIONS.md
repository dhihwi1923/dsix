# 版本与代号

版本号写在 `scripts/build.mjs` 的 `RELEASE` 里，代号同时出现在：

- `uname -a` 的 release 字段：`1.0-amethyst-<hash>`
- `/proc/version`、`/etc/dsix-release` 的 `CODENAME=`
- 登录横幅和落地页副标题
- `neofetch` 的 OS 字段

## 发布顺序（用户定的，不要改顺序）

| 版本 | 代号 | 状态 |
|---|---|---|
| 1.0 | **Amethyst** | 已发布 |
| 1.1 | **Armor** | 已发布（tag `v1.1`） |
| 1.2 | Acacia | 计划 |
| 1.3 | Armadillo | 计划 |
| 1.4 | Arrow | 计划 |
| 2.0 | （待定） | 开发中 |

用户说"发布"时，按上表依次推进：改 `RELEASE` 为 `1.1-armor-<hash>`，同时更新登录横幅 /
落地页 / `docs/VERSIONS.md` 的状态列，跑全量测试后重新打包 `dist-toy`。

> 注意：代号只进版本字符串和登录横幅，**不要**改落地页主标题（主标题永远是 `DSIX`）。

## 2.0 的开发情况（未发布）

2.0 的第一件事是**包管理器**：`dsixpm` + `.dpk` 格式，同时把游戏从 base 镜像里搬出去。

- `src/bin/dsixpm.js`：install / remove / list / info / files / owner / verify / build
- `scripts/build-dpk.mjs`：构建时把 2048、cmatrix、bsdgames 打成 `dist/pkg/*.dpk`，
  并从 `dist/fs` 里删掉这些文件（base 15.1 MB → 12.6 MB）
- 包格式是**普通 ustar 归档**：`manifest.json` + `payload/`（相对 `/usr/local`），
  逐文件 sha256，装前校验
- `test/pkg.mjs`（41 项）；`test/games.mjs`、`test/bsdgames.mjs` 改成先装包再测
- 上传目标改成 **shell 当前目录**（不再是文件树最后展开的目录）
- `rogue`：Rogue 5.4.4 编成 wasm 并打包（补丁只有两处：去掉 fork 的 shell escape、
  修 `plant_gold` 的 K&R 参数类型——后者在 -O2 下会让 clang 编出一个 `unreachable`
  的 thunk，一进函数就 trap）。见 [ROGUE.md](ROGUE.md)
- `dsixbackup`：把可写层（文件 + 已装的包）打成普通 ZIP，可经预览栏 ⭳ 下载到主机、
  拖回来恢复；恢复前逐个校验 sha256，校验不过一份都不写。见 [BACKUP.md](BACKUP.md)
- **真权限位**：mode/属主存在 `/var/lib/dsix/fsmeta.json`（内核维护），`chmod`/`umask`/
  执行位/`EACCES` 全部生效，镜像里只有 `/root`（0700）和 `/etc/shadow`（0600）属于 root。
  `login`/`su`/`passwd` 是 setuid 程序。见 [PERMISSIONS.md](PERMISSIONS.md)
- **软链接**：`ln -s`/`readlink`/`realpath`/`lstat`，逐段解析、悬空合法、循环报 ELOOP；
  链接也随持久化和备份走。硬链接明确拒绝
- 细节见 [PACKAGES.md](PACKAGES.md)

还没有远程仓库：包从站点 `/pkg/` 下载后手动拖进来。`dist/pkg/index.json` 已经按未来
仓库的格式生成，加下载器时格式和安装逻辑都不用动。

## 1.1 「Armor」的改动摘要

1.0 是一个用 JavaScript 写的 POSIX 系统；1.1 的关键词是**真程序**——把「仿的」换成「原版
编译成 wasm」，顺手把这条路走通需要的终端垫片补齐。

- **真 wasm 用户态**：`src/runtime/wasm-host.js`，WASI 导入 + 同步系统调用；`vendor/wasi-compat/`
  补了 termios、ioctl、sigaction、getcwd/chdir、mkstemp、getpwuid、umask、ttyname、
  err(3)、BSD 头（`sys/cdefs.h`、`sys/param.h`、`sys/ttydefaults.h`、`sys/endian.h`、`sys/file.h`）
- **GNU nano 8.7.1** + 真 ncurses 6.4（terminfo 编进库里）
- **MicroPython 1.26**（`mpy`/`python`）
- **GNU less 668**（`less` + `more`）
- **bsd-games 2.17** 的 15 个程序 + `wargames`
- **街机**：2048、cmatrix（ttytris/tt 做过又删了，俄罗斯方块统一用 bsd-games 的 `tetris`）
- **终端**：全屏程序被 `^C` 打死时恢复备用屏幕；小窗口自动紧凑模式；`keydown` 兜底
  （xterm 不出 `onData` 的环境里也能打字）；`?diag=1` 键盘诊断
- **许可**：以 GPL-3.0-or-later 发布，`THIRD-PARTY.md` 逐项列第三方许可
- 仓库整理：`dist-toy/`、`toy.zip`、`.scratch/` 移出版本控制（`.git` 从 422 MB 降到 18 MB）

## 1.0 的改动摘要

见 `docs/STATUS.md`；1.0 与之前 0.9.x 的主要差别是：中文/UTF-8 支持、`tar`、二进制 I/O、
虚拟控制台（默认隐藏）、串口日志、`cal` 1752、`$`/`#` 提示符、neofetch。
