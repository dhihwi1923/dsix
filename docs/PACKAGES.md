# 软件包：`.dpk` 与 `dsixpm`

> 状态：**能用**（2.0 的第一块）。游戏与 bsd-games 已经从 base 镜像里搬出去，
> 变成 `dist/pkg/*.dpk`，用 `dsixpm install` 装回来。

![软件包下载页](release/pkg-index.png)

## 为什么要有它

1.1 的镜像一直在长：每加一个程序，所有人就都要多下载一份，哪怕根本不玩俄罗斯方块。
2.0 的第一件事是把「程序」和「系统」分开：

```
base 镜像   12.6 MB   内核、sh、coreutils、nano、less、MicroPython
dist/pkg/    2.5 MB   2048、cmatrix、bsdgames —— 想要哪个装哪个
```

而且 DSIX 的文件系统本来就有两个层：只读的 `fs.data` + 可写的覆盖层（会持久化到
IndexedDB）。装包就是往覆盖层里写文件，一行持久化代码都不用改。

## `.dpk` 是什么

**就是一个普通的 ustar 归档**，改了个后缀。没有压缩、没有私有头部：

```
manifest.json          元数据 + 每个文件的 sha256
payload/bin/tetris     安装树，路径相对 /usr/local
payload/share/...
```

```
$ tar -tf bsdgames_2.17.dpk      # 用系统自带的 tar 就能拆开看
manifest.json
payload/bin/primes
payload/bin/tetris
...
```

`manifest.json`：

```json
{
 "dpk": 1,
 "name": "bsdgames",
 "version": "2.17",
 "arch": "wasm",
 "summary": "15 classic BSD games, plus the wargames script",
 "depends": {},
 "provides": [],
 "conflicts": [],
 "files": [
  { "path": "bin/tetris", "size": 134490, "sha256": "…", "mode": 493 }
 ]
}
```

规矩：

- `payload/` 下的路径就是相对 `/usr/local` 的路径，`tar` 里的 `..` 一律拒绝
- `files` 必须把 `payload/` 里的**每个**文件列全：多一个、少一个都拒绝安装。
  这是为了防止「装了但卸载时删不掉」的孤儿文件
- `size` 和 `sha256` 装前逐个核对。不作信任链（那是签名的事），只挡下载/上传损坏
- `arch` 目前只有 `wasm`。没有共享库，没有 `.so`，所有依赖都编进二进制

为什么不压缩：2.5 MB 的全部游戏离 16 MB 的上传上限差得远，而不压缩的代价是
`tar -tf` 立刻可读——排错和「这是标准格式」的说法都不需要额外解释。
以后要压缩，靠 gzip 魔数嗅探就能向后兼容，格式不变。

## 装到哪、怎么找得到

```
/usr/local/bin      程序
/usr/local/share    数据
/var/lib/dsixpm/installed.json   数据库（版本、文件清单、sha256）
```

`PATH` 是 `/usr/local/bin:/usr/bin:/bin`，所以装来的东西**默认盖过** base 里的同名程序。
`/usr/local` 和 `/var` 都在持久化范围内，刷新后包还在。

`manifest.json` 里的 `mode` 是**真的**：`dsixpm` 装完每个文件都会 `chmod` 成清单里的
值（`bin/*` 是 0755，其余 0644），并且内核随后按它检查执行权限（见
[PERMISSIONS.md](PERMISSIONS.md)）。清单条目带 `target` 字段时是软链接（`mode` 记为 `0o120777`）：安装时用 `symlink(2)`
创建，`dsixpm build` 会把构建目录里的符号链接原样打进包（ustar typeflag `2`），
`dsixpm verify` 按链接目标校验而不是跟随链接。

## 依赖与版本

`depends` 是 `名字 → 版本区间`，区间语法故意只有五种：

```
*            任何版本
=1.2.3       相等
>=1.2.3  >1.2.3  <=1.2.3  <1.2.3
>=1.0,<2.0   逗号表示「并且」
```

- `provides` 声明虚拟包名，依赖解析会认
- `conflicts` 双向检查：新包装的时候看已装的，已装的也看新包的
- 解析器是**贪心 DFS，不回滚**。装一个包时把它的依赖按拓扑序装好；
  版本冲突直接报错，让人自己决定，不做自动降级——这个规模下回滚得不偿失
- 升级用 `--upgrade`：先算旧包里有、新包没有的文件，装完删掉；数据库整条替换

## 命令

```
dsixpm install FILE.dpk...        --dry-run 只看计划，--upgrade 覆盖，--force 忽略检查
dsixpm remove NAME...
dsixpm list
dsixpm info NAME | FILE.dpk
dsixpm files NAME
dsixpm owner PATH
dsixpm verify [NAME...]
dsixpm build DIR -o OUT.dpk
```

真实输出：

```
$ dsixpm install bsdgames_2.17.dpk
installed bsdgames 2.17 (16 files, 2.1 MB)

$ dsixpm list
NAME                 VERSION  FILES      SIZE  SUMMARY
bsdgames                2.17     16     2.1 MB  15 classic BSD games, plus the wargames script
1 package                                  2.1 MB

$ dsixpm remove bsdgames
removed bsdgames 2.17 (16 files)
```

几条刻意的行为：

- **先落盘，再宣布。** 数据库写失败时不会先打印 "installed"：报出来的事情就是发生了的
- **依赖不满足就拒绝**，`beta` 需要 `alpha` 时删 `alpha` 会被挡住，
  除非 `alpha` 也在同一条 `remove` 里（一起删）
- `--dry-run` 什么都不改，包括数据库
- `verify` 重新算 sha256，能发现被改过或删掉的文件，退出码 1

## 从哪儿来

现在**没有远程仓库**——这是故意的第一步。包是构建产物，从站点 `/pkg/` 下载，
拖进终端（文件落在 shell 的当前目录），然后 `dsixpm install`。

`dist/pkg/index.json` 已经按「未来仓库」的格式生成了：

```json
{ "format": 1, "packages": [
  { "name": "bsdgames", "version": "2.17", "depends": {}, "size": 2240512,
    "file": "bsdgames_2.17.dpk", "sha256": "…" } ] }
```

以后加 `dsixpm update/search/upgrade` 时，只需要在这个 JSON 上加一个下载器，
包格式和安装逻辑不用动。这一步还没做，因为沙箱站的 CORS 和「谁来托管仓库」
都还没定。

## 怎么造包

**在系统里**（适合自己玩）：

```
$ mkdir -p /tmp/mine/bin
$ printf '{"name":"mine","version":"0.1","summary":"hello"}' > /tmp/mine/DSIX-PKG.json
$ printf '#!/bin/sh\necho hello from a package\n' > /tmp/mine/bin/hello
$ dsixpm build /tmp/mine -o /tmp/mine_0.1.dpk
built /tmp/mine_0.1.dpk (mine 0.1, 1 files, 30 B -> 4 KB)
$ dsixpm install /tmp/mine_0.1.dpk
$ hello
hello from a package
```

`dsixpm build` 会自己算 `files`、`size`、`sha256`，把 `DSIX-PKG.json` 从负载里排除。

**在宿主机上**（发布流程）：`scripts/build-dpk.mjs` 的 `PACKAGES` 表列出了每个包
从镜像里取哪些文件。构建顺序是「先编进 `dist/fs`，再打包成 `.dpk`，最后从镜像里删掉」，
所以包里的字节和系统自己编出来的字节是同一份：

```
  package bsdgames 2.17: 16 files, 2.1 MB -> bsdgames_2.17.dpk (2.1 MB)
  moved 18 files out of the base image (install them with dsixpm)
```

## 已知限制

- **没有签名**，也没有远程源。sha256 只挡损坏，不挡「源被换掉」
- **没有回滚**：安装中途 I/O 失败会留下已经写进去的文件（sha256 在写之前就校验过了）
- **数据库原地写**（worker 里没有 `rename(2)` 绑定），掉电式崩溃可能留下半截 JSON——
  会报「corrupt」而不是静默当成空表
- **没有文件属主**：`mode` 会落实（`chmod`），但 `uid`/`gid` 一律是安装者；没有共享库、
  没有脚本依赖声明（`#!/usr/bin/env python` 之类的依赖得自己写进 `depends`）
- sha256 是纯 JS 实现，2 MB 的包大约要多花一秒
- 硬链接（ustar typeflag `1`）不支持，软链接（`2`）支持
- 持久化有 ~400 ms 的防抖：装完立刻关标签页可能丢掉最后一笔写入（正常刷新没问题）
- 文件超过 2 MB 后，同步的 localStorage 镜像存不下，只剩 IndexedDB 一份快照

## 和备份的关系

装进来的包就在 `/usr/local`，所以 [dsixbackup](BACKUP.md) 打快照时会一起带走，
`/var/lib/dsixpm/installed.json` 也是。恢复之后 `dsixpm list` / `verify` 直接是对的。
反向不成立：`.dpk` 只装程序，不保存你的文件。

## 测试

`test/pkg.mjs`（41 项）走一遍完整路径：base 里确实没有 `tetris` → 拖入 `.dpk` →
`info` 校验 → 安装 → `which`/`files`/`owner`/`verify` → 真的跑起来 → 重复安装被拒 →
`build` 造出带依赖和冲突的合成包，逐条验依赖、版本区间、冲突、被依赖不能删 →
刷新后数据库和文件都在 → 卸载干净。

`test/games.mjs` 和 `test/bsdgames.mjs` 也改成先 `dsixpm install` 再测——
包里的程序和镜像里的程序必须是同一个可观察行为。
