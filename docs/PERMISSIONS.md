# 权限位与软链接

![ls -l 的真实模式、软链接目标、去掉 x 位后执行被拒](release/perm-symlink.png)

> 状态：**真的**。`chmod 644 prog` 之后 `./prog` 就真的起不来了，`chmod 700 dir` 就
> 真的能把别的账号挡在外面；`ln -s` 建出来的链接在 `cd`、`open`、`exec`、`ls`、
> 备份、重启之后都还是链接。

## 为什么之前是假的

底层是 BrowserFS（read-only ZIP + 可写覆盖层）。它的每个文件只有一个字节串，没有
inode，`mode` 字段是内存里临时算出来的，`chmod` 一路返回 ENOTSUP。于是：

- `ls -l` 永远显示 `-rwxr-xr-x`，因为 `/usr/bin/*` 是「猜」的
- `chmod` 不存在（`binding.chmod is not a function`）
- `ln -s` 直接拒绝，`readlink` 读不到任何东西
- `exec` 不看 x 位，任何文件都能「运行」

## 现在的事实来源

内核自己保存元数据，按**绝对路径**索引：

```
/var/lib/dsix/fsmeta.json
```

格式是 `{version, entries: {path: [mode, uid, gid, link?]}}`，`null` 表示「用默认值」。
一条规则让它成为文件系统而不是例外表：

> **没有条目的路径** = 普通文件 `0644`、目录 `0755`、属主 `1000:1000`。

只有偏离默认的东西才写进去，所以镜像里这张表只有 ~170 条：全部是 `0755` 的程序
（外加 `/root` 和 `/etc/shadow`）。`scripts/pack-fs.mjs` 在打包时扫一遍 `dist/fs`
生成它，因此第一次开机 `ls -l` 就是对的。

如果这张表丢了或是坏的（很旧的快照、被手改坏），内核退回到一条保守规则：`/bin`、
`/usr/bin`、`/usr/local/bin` 里的普通文件按 0755，其余 0644，并在内核日志里说一声——
系统还能启动，而不是所有程序都不可执行。

改动立刻生效、几秒内落盘：`chmod`/`chown`/`ln -s` 之后内核会把表整体重写一次
（`writeFileSync`，小文件，几十 KB 以内），随后跟可写层一起进 IndexedDB 快照，
也会进 `dsixbackup` 的 ZIP。

### 属主

镜像是**单管理员**系统：基础文件属于默认账号 `uid=1000`（`browsix`），因为控制台
默认就以它登录。两个例外在打包时写死：

| 路径 | mode | 属主 |
|---|---|---|
| `/root` | `0700` | `0:0` |
| `/etc/shadow` | `0600` | `0:0` |

`su` 建的文件属于 `0:0`，所以 `cat /root/x` 从 `browsix` 看是 Permission denied，
`su -c "cat /root/x"` 就能读——这就是演示权限模型的最短路径。

### setuid

内核里有一张白名单（`SETUID_PROGRAMS`）：`/bin/login`、`/usr/bin/su`、
`/usr/bin/passwd` 以 **root** 运行，它们认证完再把 `BROWSIX_UID`/`BROWSIX_GID` 写进
子进程环境，子进程按该身份启动。其它程序**只能继承父进程的身份**——否则
`BROWSIX_UID=0 sh` 就是整套权限位的后门。

### umask

每个进程有 `umask`（默认 `0022`），`open(O_CREAT)` 用 `mode & ~umask`，`mkdir` 同理。
`umask(2)` 是同步系统调用 60，dash 启动时会问一次。

> 顺带修掉一个老 bug：emscripten 的 `SYSCALLS.umask` 默认是 `0777`，于是 dash 的
> `umask` 显示 0777，并且把它交给 `mkdir(2)` 的 0777 先掩成 0 —— `mkdir x` 建出来的
> 目录是 `d---------`，连自己都进不去。`scripts/patch-dash.mjs` 把它改成 022。

## 检查点

权限不是装饰，下面每一处都会真的返回 `EACCES`/`EPERM`：

| 操作 | 检查 |
|---|---|
| 路径解析 | 每一级目录都要有 x 位（`deniedTraverse`），否则 `EACCES`——所以 0700 的目录里有什么，别人连「存在与否」都问不出来 |
| `open` | 已有文件按 r/w 位；新建文件要父目录 w+x |
| `exec` | 目标文件**任意**一个 x 位；root 也不能运行 0644 的文件 |
| `unlink`/`rmdir`/`rename`/`mkdir`/`symlink` | 父目录 w+x |
| `chmod` | 属主或 root，否则 `EPERM` |
| `chown` | 只有 root |
| `readdir` | 目录 r 位 |
| `access(2)`/`test -x` | 完整的 owner/group/other 判定 |

root 的例外只有两条，与 POSIX 一致：读写不受限；目录总能穿过。

## 软链接

`ln -s TARGET NAME` 做两件事：

1. 在可写层建一个**占位文件**，内容是目标字符串（所以 `lstat` 的 size 就是目标长度，
   而万一元数据丢了，内容本身还告诉你它指向哪里）
2. 在 `fsmeta.json` 里记一条 `{link: TARGET}`

这样链接会自然出现在 `readdir` 里，`ls`、`find`、文件树都不用改；所有 I/O 在内核
里就被解析掉了。

### 解析

`resolvePath()` 逐段展开，规则与 POSIX 相同：

- 链接的目标如果是相对路径，**相对链接所在目录**（不是 cwd）解释
- `..` 在展开后的规范路径上回退（物理解析）
- 上限 40 层，超过是 `ELOOP`
- `lstat`、`readlink`、`unlink`、`rename`、`mkdir`、`symlink` 不跟随最后一段；
  `stat`、`open`、`chdir`、`exec`、`access`、`chmod` 跟随
- 路径末尾带 `/` 时，最后一段也跟随（POSIX）

代价是零：解析只在有链接时才走链表（`hasLinks`），大部分系统一个链接都没有。

### 悬空与循环

悬空链接是合法链接：`ls -l` 显示 `-> /nowhere`，`cat` 是 ENOENT，`test -e` 为假，
`test -L` 为真。循环链接在解析时被 40 层上限拦下（ELOOP）。

## 工具

| 工具 | 说明 |
|---|---|
| `chmod [-R] MODE FILE...` | 八进制或符号（`u+x`、`go-w`、`a=r`、`u+rw,g+r`），`X` 只在目录或已有 x 位时生效 |
| `chown UID[:GID] FILE...` | root 专用（`-1` 表示不改） |
| `ln -s [-f] [-v] TARGET... LINK` | 硬链接明确拒绝（见下） |
| `readlink [-f/-e/-m] FILE` | `-f` 走完整解析 |
| `realpath [-e/-f/-m/-s] PATH` | 同上，`-s` 纯词法 |
| `ls -l` | 类型位、真实 mode、属主/属组（读 `/etc/passwd`）、链接目标 |
| `cp` | 复制**保留 mode**（`-p` 精确保留，默认过 umask）；默认跟随链接，`-P` 复制链接本身 |
| `mv` | 先试 `rename(2)`，链接和目录都按条目移动 |
| `mkdir [-p] [-m MODE]` | `-m` 精确保留 mode（不再过 umask） |

### 硬链接：没有

两个目录项指向同一个 inode，这件事底层字节存储表达不了。`ln`（不带 `-s`）会直接说明
原因并退出 2，而不是偷偷复制一份——复制的两份之后会各自漂移。

### 为什么这些工具重写了

- `mkdir`：原来那个 `mkdir -p 已存在的目录` 会**死循环**（父路径遍历在走到头之后还
  在往后拼 `undefined/`）
- `cp`：原来只搬字节，不搬 mode。权限位变真之后，`cp /usr/bin/x /usr/local/bin/`
  出来的东西不能执行
- `ls`：原来长格式硬编码 `browsix browsix`，且对 EACCES 一律报 "No such file"
- `mv`：原来只能 copy+unlink（`binding.rename` 不存在），链接会被解引用

## 与 WASI 的关系

wasm 程序通过 WASI 拿到 `path_symlink` / `path_readlink` / `path_filestat_get`
（`lookupflags` 决定 stat 还是 lstat），所以 `ls`、`find`、`tar` 这类程序看到的是真链接。
WASI 没有 `chmod`，所以 `chmod`/`chown` 目前只由 JS 用户态提供（`dsixpm` 用它落实
`.dpk` 里的 mode）。

## 备份与恢复

`dsixbackup` 的 ZIP 里会带上 `files/var/lib/dsix/fsmeta.json`，恢复时和别的文件一样
逐文件校验 sha256。恢复完**刷新页面**，内核会重新读这张表（`restorePersist()` 在
重放快照之后才 `loadFsMeta()`，顺序反了的话上一次会话的 `chmod` 就全丢）。

## 测试

- `test/perm.mjs`（34 项）：`ls -l` 的显示、八进制/符号 chmod、执行位真的拦住执行
  （包括 root 去掉 x 位）、`test -x`、越权读目录、chmod 别人的文件、umask、刷新后保留
- `test/symlink.mjs`（29 项）：创建/相对目标/三级链/悬空/循环/`cd` 进链接目录/
  通过链接执行/`rm` 不动目标/`mv` 移动链接本身/`cp` 跟随/`ln` 拒绝硬链接/刷新后解析

FAST 全集里两个套件都在列。
