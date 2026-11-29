# 在自己的机器上编译程序给 DSIX 用

系统里没有编译器。你的 C/C++ 在**宿主机**上编译成 WebAssembly（或 JavaScript），
产物丢进浏览器的文件系统，然后在终端里直接运行。

---

## 1. 两种编译方式

```bash
cd browsix-posix
npm run cc -- hello.c          # 真 WebAssembly（wasi-sdk / wasi-libc）
npm run cc-js -- hello.c       # JavaScript（Emscripten wasm2js）
```

| | `npm run cc`（wasm） | `npm run cc-js`（JS） |
|---|---|---|
| 工具链 | wasi-sdk（`../toolchain/wasi-sdk-*`） | emscripten（`../toolchain/emsdk`） |
| 产物 | 单个 JS 文件，内含 base64 的 `.wasm` | 单个 JS 文件（wasm2js 输出 + 宿主层） |
| 大小（只读 `/etc/hostname` 的例子） | ~30 KB | ~90 KB |
| 启动 | ~15 ms | ~20 ms |
| 文件 I/O | 走 WASI `path_open` | 走 Emscripten syscall 层 |
| 依赖 | 必须有 wasi-sdk | 必须有 emscripten |

两条路都要求**静态链接、单文件、无 `.so`**。

### 产物去哪了

- 写到 `dist/fs/usr/bin/<name>`，并登记进 `dist/fs/index.json`
- **刷新页面**即可按名字运行（`npm run serve` 必须开着）
- `-o NAME` 指定名字；重名时自动加后缀（`-w` / `-js`），不会覆盖已有工具
- 想永久进镜像：把源码放进 `src/c/`，然后 `npm run build`（会编 `.c`、`.cc`、`.cpp`）
- 想放进用户目录：拷到 `/usr/local/bin`（PATH 里有它，且参与持久化）
- ⚠️ `npm run build` 会清空 `dist/`，用 `cc` 装的程序需要重装

---

## 2. 运行时的能力边界

编译成 wasm 后，程序通过 WASI 向宿主请求一切。宿主实现了这些导入：

```
args_get args_sizes_get environ_get environ_sizes_get
fd_read fd_write fd_close fd_seek fd_fdstat_get fd_fdstat_set_flags
fd_prestat_get fd_prestat_dir_name              （预打开 "/"，所以绝对路径可用）
path_open path_unlink_file path_create_directory path_remove_directory
path_filestat_get fd_filestat_get
clock_time_get clock_res_get random_get proc_exit sched_yield poll_oneoff
```

内核那边真正落地成系统调用的有：

```
read write open close unlink execve chdir getpid getppid access kill
rename mkdir rmdir dup dup3 pipe2 ioctl wait4 llseek stat64 lstat64
fstat64 getdents64 fcntl64 getcwd rt_sigaction exit_group
```

MicroPython 之后又补了三个 WASI 导入和三个 DSIX 扩展：

| 导入 | 作用 |
|---|---|
| `fd_sync` | 空操作（写穿） |
| `path_rename` | `rename(2)`，内核已有 |
| `path_readlink` | `readlink(2)`，同步 trap 89 |
| `dsix_tty_raw` | 终端行规程（原始/正常），WASI 没有 ioctl |
| `dsix_getcwd` | 拿内核的当前目录，wasi-libc 只会返回 `"/"` |
| `dsix_chdir` | 改当前目录 |

另外宿主对所有路径做了一次「先 cwd、后根」的解析：wasi-libc 会先把
`open("x")` 用 `getcwd()` 变成绝对路径再按 preopen 拆，而它自己的 cwd
永远是 `/`，所以相对路径过去会落到根目录。现在相对名优先按内核的 cwd
解析，`ENOENT` 再退回根目录，两种写法都能用。

### 明确不支持

| 缺什么 | 表现 |
|---|---|
| `fork` / `exec` 后重新加载 | 做不到（wasm 的栈不可复制） |
| 线程（`pthread`） | 没有 threads sysroot |
| `socket` / 网络 | 没有同步 socket 通道 |
| `mmap` | 没有 |
| ~~`opendir` / `readdir`~~ | 已实现 `fd_readdir`（2026 年补的） |
| `symlink` / `readlink` / `lstat` | 有，走内核的元数据表（见 [PERMISSIONS.md](PERMISSIONS.md)） |
| `chmod` / `chown` | 内核有系统调用，但 WASI 没有对应导入：只有 JS 用户态（`dsixpm`/`chmod`）能用 |
| `signal` / `sigaction` | 基本无效 |
| `select` / `poll` | `poll_oneoff` 是空壳（不睡眠） |

`opendir` 的替代：把文件名作为参数传进来，或者在 shell 里用通配符
（`myprog /etc/*`），shell 会展开成参数列表。

### 内存与 I/O 的几个事实

- 模块内存是**私有**的（不是共享内存），每次 syscall 用 64 KiB 的共享缓冲区中转：
  单次 `read`/`write` 超过 64 KiB 会被自动切块，**不用你操心**
- 模块内存可以增长（`__heap_base` 之上），`malloc` 大块没问题
- `argv[0]` 是程序在系统里的路径；`environ` 来自 shell
- `main` 返回后进程退出：宿主会在 `_start` 返回时调用 `proc_exit`，
  libc 的 `exit()` 会 flush 标准流。**如果程序被信号杀死，缓冲区里的输出会丢**，
  长时间输出的程序建议自己 `fflush(stdout)`
- 终端相关的 `isatty`、`ioctl(TIOCGWINSZ)`、`tcgetpgrp` 都是真的（内核 tty）

---

## 3. 写 C 的要求

能用：

- C99 / C11（clang 默认 `gnu17`）、可变参数宏、`static inline`、VLAs
- 标准库：`stdio`、`stdlib`、`string`、`ctype`、`time`、`math`（链接时加 `-lm` 不需要，默认带）
- 文件：`fopen/fread/fwrite/fgets/fprintf`、`open/read/write/lseek`、`stat`、`access`、
  `mkdir/rmdir/unlink/rename/chdir/getcwd`
- 进程：`getpid/getppid`、`kill`、`wait`（**没有 fork，所以没什么可等**）
- 时间：`clock_gettime`（`CLOCK_MONOTONIC` 有真实值）

不能/不要用：

- `fork`、`system`、`popen`、`pthread_*`
- `opendir/readdir`（见上）
- `socket`、`select`、`mmap`
- `signal` 处理器（`sigaction` 是桩）

最小例子：

```c
#include <stdio.h>

int main(int argc, char **argv) {
    printf("hello from %s\n", argv[0]);
    FILE *f = fopen("/etc/hostname", "r");
    if (f) {
        char line[64];
        if (fgets(line, sizeof line, f))
            printf("host: %s", line);
        fclose(f);
    }
    return 0;
}
```

```bash
npm run cc -- hello.c
# 刷新页面后：
# hello
```

---

## 4. 写 C++ 的要求

编译脚本按扩展名自动选 `clang++`：`.cc`、`.cpp`、`.cxx`、`.C`。

**必须没有异常**。`npm run cc` 会自动加 `-fno-exceptions`；自己写 Makefile 时也要加，
否则链接报 `undefined symbol: __cxa_throw`（这个 sysroot 的 libc++abi 没编异常运行时，
`-fwasm-exceptions` 也缺 `__cpp_exception`）。

能用：

- libc++：`std::string`、`std::vector`、`std::map`、`std::sort`、`std::unique_ptr`、
  `std::function`、lambda、模板、继承与虚函数、静态初始化/析构
- `std::cout` / `<iostream>`（能用，但见下面的体积）
- RTTI（虚表、`typeid`）；`dynamic_cast` 未实测

不能：

- `throw` / `try` / `catch`
- `std::thread`、`std::mutex`、`std::async`
- C++ 的 `std::filesystem`（底层要 `opendir`）

体积差别很大：

| 用的东西 | 产物大小 |
|---|---|
| `<cstdio>` + 容器 | ~32 KB |
| 加 `<iostream>` | ~250 KB |

做小工具建议 `#include <cstdio>` + `printf`，需要拼接用 `std::string`。

例子：

```cpp
#include <cstdio>
#include <string>
#include <vector>
#include <map>

int main() {
    std::vector<std::string> v = {"a", "b"};
    std::map<std::string, int> m;
    int i = 0;
    for (const auto &s : v) m[s] = ++i;
    for (const auto &kv : m)
        std::printf("%s=%d\n", kv.first.c_str(), kv.second);
    return 0;
}
```

---

## 5. 常见错误对照

| 报错 | 原因 | 处理 |
|---|---|---|
| `this program needs WASI calls the host does not implement: fd_readdir` | 用了 `opendir` | 改成接收文件名参数 |
| `undefined symbol: operator delete(void*, unsigned long)` | 当 C 编了 C++ | 用 `.cpp` 扩展名 |
| `undefined symbol: __cxa_throw` | 用了异常 | 加 `-fno-exceptions`，删掉 `throw` |
| `wasm-ld: error: unable to find library -lunwind` | 同上 | 同上 |
| 编译成功、运行 `Hangup` | 程序崩了（未捕获的 JS 异常 / 越界） | 看浏览器控制台；先试最小程序 |
| `xxx: not found` | 没装在 PATH 里 / 没刷新页面 | 刷新；或 `ls /usr/bin/xxx` |
| 输出少了一截 | 进程退出前没 flush | `fflush(stdout)` |

---

## 6. 实现位置（想改的话）

| 文件 | 作用 |
|---|---|
| `scripts/cc-wasm.mjs` | 单文件编译（wasm）+ 导入检查 + 安装 + 写 index.json |
| `scripts/cc-js.mjs` | 单文件编译（JS） |
| `scripts/build-wasm.mjs` | 批量编译 `src/c/`，`knownImports` 就是支持面清单 |
| `src/runtime/wasm-host.js` | wasm 宿主层：WASI 实现、SAB 中转、启动/退出 |
| `src/runtime/browsix-wasi.js` | wasm2js 宿主层（Emscripten 路径） |
| `scripts/patch-node.mjs` | 给 browser-node 打补丁（Buffer、PATH 等） |

---

## 7. 目录列举（opendir / readdir）——已支持

宿主的 `fd_readdir` 现在把内核的 Linux dirent 转成 WASI 格式（头 24 字节，
名字紧跟其后、**不带**结尾 NUL —— wasi-libc 的步长就是 `24 + d_namlen`）。
一次 `getdents(2)` 的结果会缓存起来跨调用分发，因为 libc 常常只给一个
dirent 大小的缓冲区。

```c
DIR *d = opendir("/usr/bin");
struct dirent *e;
while ((e = readdir(d)))printf("%s %s\n", e->d_name, e->d_type == DT_DIR ? "dir" : "file");
closedir(d);
```

`d_type` 也是真的：内核在 `getdents` 时对每个名字做一次 `stat`，所以
`find -type d` 这类程序可以工作。

## 8. C++ 异常（`--exceptions`）

默认是 `-fno-exceptions`（小、快）。要 `try`/`catch`/`throw`：

```bash
npm run cc -- app.cpp --exceptions
```

它改用 `-fwasm-exceptions` 并链接 sysroot 的 `eh/` 目录（libc++/libc++abi/
libunwind），还要加 `-mllvm -wasm-use-legacy-eh=true`：wasi-sdk 34 的预编译
`eh/` 库用旧编码，而 clang 默认发新指令，混在一起 V8 会拒绝加载。

代价：**异常运行时约 350 KB**，只有需要时才开。

## 9. fork()（实验性，默认关闭）

没有堆快照，所以"子进程"是**重新执行同一个程序**：

```js
var fork = require('browsix-fork');
var pid = fork.fork();     // 子进程里返回 0，父进程里返回子进程 pid
if (pid === 0) {
    // 子进程：从这里往下走（变量是重新初始化的）
    process.exit(0);
}
fork.waitpid(pid, function (st) { console.log('child exited', st.code); });
```

- 默认关闭，必须 `BROWSIX_FORK=1`（或 `fork.fork({force:true})`）
- 语义差别：fork 之前代码会跑两次；子进程看不到父进程的变量；打开的 fd、
  cwd、argv 是继承的
- 子进程用一个"第几次 fork"的索引来定位自己（`BROWSIX_FORK_INDEX`），所以
  `fork(); fork();` 这种模式也能对上号，不会变成每个子进程都继续 fork
- `fork.waitpid(pid, cb)` 的回调是 `(code, signal)`；已经退出的子进程也能等到，
  `fork.waitpid(-1, cb)` 等"任意一个还没被回收的子进程"
- `fork.kill(pid, sig)` 通过 `/proc/kill` 发信号
- 局限：`process.exit()` 在当前 JS 回合里不是立即中断的，所以子进程分支里
  执行完 `process.exit()` 之后如果再调用 `fork()` 会返回 -1 而不是再造一个
  子进程
- 演示：`BROWSIX_FORK=1 fork-demo`

---

## 10. 命令清单

`npm run build` 之后可以从 `dist/fs/index.json` 生成：见 [TOOLS.md](TOOLS.md)。
新增工具的建议做法：

1. `src/bin/名字.js`，第一行 `#!/usr/bin/env node`
2. 读文件用异步 `fs.readFile`（`*Sync` 在这个运行时是坏的）
3. **写完输出要在回调里再 `process.exit()`**，否则退出会丢缓冲；
   不显式退出又可能在管道读端提前关闭时挂住 shell
4. 加进 `test/` 的套件，`scripts/test-all.mjs` 里登记
