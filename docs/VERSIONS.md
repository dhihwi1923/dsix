# 版本与代号

版本号写在 `scripts/build.mjs` 的 `RELEASE` 里，代号同时出现在：

- `uname -a` 的 release 字段：`1.0-amethyst-<hash>`
- `/proc/version`、`/etc/dsix-release` 的 `CODENAME=`
- 登录横幅和落地页副标题
- `neofetch` 的 OS 字段

## 发布顺序（用户定的，不要改顺序）

| 版本 | 代号 | 状态 |
|---|---|---|
| 1.0 | **Amethyst** | 当前 |
| 1.1 | Armor | 计划 |
| 1.2 | Acacia | 计划 |
| 1.3 | Armadillo | 计划 |
| 1.4 | Arrow | 计划 |

用户说"发布"时，按上表依次推进：改 `RELEASE` 为 `1.1-armor-<hash>`，同时更新登录横幅 /
落地页 / `docs/VERSIONS.md` 的状态列，跑全量测试后重新打包 `dist-toy`。

> 注意：代号只进版本字符串和登录横幅，**不要**改落地页主标题（主标题永远是 `DSIX`）。

## 1.0 的改动摘要

见 `docs/STATUS.md`；1.0 与之前 0.9.x 的主要差别是：中文/UTF-8 支持、`tar`、二进制 I/O、
虚拟控制台（默认隐藏）、串口日志、`cal` 1752、`$`/`#` 提示符、neofetch。
