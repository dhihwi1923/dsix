# 备份与恢复：`dsixbackup`

> 状态：**能用**。一份快照就是一个普通 ZIP，里面有 `snapshot.json` 和 `files/`，
> 宿主机上任何解压工具都能打开。

![备份文件在预览栏里，右上角是下载按钮](release/backup-download.png)

## 为什么需要

DSIX 的可写层存在浏览器的 IndexedDB / localStorage 里。清浏览器数据、换设备、换浏览器
配置、点一下「清空存储」——文件、笔记、装好的包全都没了。base 镜像能重新下载，
**你的状态不能**。

所以有两件事必须成立：

1. 能把状态打包成一个**文件**（`.zip`，一个单位，不是一堆零散文件）
2. 这个文件能**离开浏览器**再回来（预览栏的 ⭳ 下载 / 拖拽上传）

快照里除了普通文件，还带**权限位与软链接**：内核的元数据表
`/var/lib/dsix/fsmeta.json` 本身就是可写层里的一个文件，跟着一起打包；恢复后刷新页面，
`chmod` 出来的 mode 和 `ln -s` 建出来的链接都会回来（见 [PERMISSIONS.md](PERMISSIONS.md)）。

## 命令

```
dsixbackup [FILE.zip]          写一份快照（默认 dsix-backup-YYYYMMDD-HHMM.zip）
dsixbackup list FILE.zip       看快照里有什么
dsixbackup restore FILE.zip    恢复（--dry-run 只看计划）
```

实际上：

```
$ dsixbackup
scanning…
backed up 9 files (3 KB) from 1.1-armor-d80f112
  /home/browsix/dsix-backup-20261129-1227.zip (6 KB)

$ dsixbackup list dsix-backup-20261129-1227.zip
snapshot   2026-11-29T04:30:27.132Z
release    1.1-armor-d80f112
files      9 (3 KB)
archive    6 KB
tmp        not included

  129 B     /etc/dsix-release
  ...
  13 B      /home/browsix/note.txt

$ dsixbackup restore dsix-backup-20261129-1227.zip
restoring 9 files from 2026-11-29T04:30:27.132Z…
restored 9 files (3 KB)
```

## 里面有什么

**包含**（用户态的整个可写层）：

| 路径 | 内容 |
|---|---|
| `/home`、`/root` | 你的文件 |
| `/etc` | 配置（口令、motd 等；不含 `/etc/dsix-caps`） |
| `/var` | 包数据库、`/var/games` 的高分表 |
| `/usr/local` | **装进来的软件包** |
| 其它 | 你在 `/` 下自己造的东西 |
| `/tmp` | 默认**不**包含，`--all` 才带上 |

**不包含**（只读镜像，每次开机重新下载，备份它们只会让文件变大）：

```
/bin /sbin /lib /boot /usr/bin /usr/sbin /usr/lib /usr/share /usr/include
/node_modules /opt /proc /dev /sys /index.json
```

恢复时如果快照里出现这些路径，会**拒绝整份恢复**而不是偷偷写进去——它们是 base 的地盘，
覆盖了会在下一次更新时行为错乱。

## 格式

```
snapshot.json     格式版本、生成时间、release、文件清单（路径/大小/sha256）、目录清单
files/home/browsix/note.txt
files/usr/local/bin/2048
files/var/lib/dsixpm/installed.json
```

- 条目是 ZIP 的 **stored**（不压缩）方式写的，为的是不依赖 deflate、字节完全可预测
- 读取时也接受 deflate 条目（浏览器有 `DecompressionStream` 就能解），所以用宿主机的 zip
  重新打包过也认得
- `snapshot.json` 里的 sha256 在写入前逐个核对：一个文件对不上，**整份恢复中止**，
  不会留下"恢复了一半"的状态
- 恢复是**合并**语义：覆盖同路径的文件，不删除快照里没有的文件。要干净的状态请先
  「清空存储」再恢复

## 和包管理器的关系

包管理器装的文件本来就在 `/usr/local`，所以备份天然包含它们，`installed.json` 也在
`/var/lib/dsixpm` 里。恢复之后 `dsixpm list` / `verify` 立刻是对的——这条在测试里是
逐项验过的，不是"应该可以"。

反过来不成立：`.dpk` 只装程序，不保存你的文件。两者解决不同的问题。

## 下载与上传

备份不出浏览器就没有意义，所以：

- 文件树里点中文件 → 预览栏右上角 **⭳** → 浏览器下载到宿主机
- 拖回来：把文件拖进终端，落在 shell 当前目录，然后 `dsixbackup restore 那个文件`
- 「清空存储」按钮现在会先确认，并告诉你先备份

## 已知限制

- 恢复是合并，不做删除；要"回到出厂"请先清空存储
- 快照里的 `release` 只是记录，不做版本校验：在 1.1 存的快照恢复到改了目录结构的
  未来版本上，可能把旧文件放到不再使用的位置
- 整个快照在内存里组装（ZIP 也是），几十 MB 的 `/home` 会吃掉等量内存
- 没有加密、没有签名：文件里就是明文
- 备份期间文件系统是活的，不是原子快照；但写入是顺序的，且每个文件都带 sha256，
  恢复时会发现不一致

## 测试

`test/backup.mjs`（31 项）：造文件 → 装一个包 → `dsixbackup` → `list` → 删文件、
卸包 → `restore --dry-run`（不写）→ `restore` → 文件、目录、内容、包数据库、`verify`、
`which` 全对 → 拒绝非 zip / 不存在的文件 → **点文件预览 → ⭳ 下载到主机 → 校验 PK 魔数 →
删状态 → 把下载的文件拖回来 → 再恢复一次**。
