# wasi-compat：给 wasm 程序一个 POSIX

wasi-libc 只实现 WASI 规定的那一小撮东西：没有终端、没有用户、没有当前目录。
真正的 C 程序（ncurses、nano、任何 `tcgetattr` 或 `getcwd` 的东西）一编译就缺符号。

这个目录补上那层，同时给 JS 工具和 C 工具用：

```
include/<h>.h      #include_next 包住真头文件，只补缺的声明
dsix_<x>.c         # 实现，落在 DSIX 私有 trap 上
```

| 头 | 实现 | 靠什么 |
|---|---|---|
| `termios.h` | `tcgetattr` `tcsetattr` `cfmakeraw` `cfgetospeed` 一族 | trap 903：读/写 tty 的 lflag（ICANON/ECHO/ISIG） |
| `sys/ioctl.h` | `ioctl(TIOCGWINSZ)` | trap 902：`struct winsize` |
| `signal.h` | `sigaction` `sigprocmask` `sigemptyset` 一族、`kill` | 自己存函数指针，永不投递（wasm 没法异步中断） |
| `pwd.h` | `getpwuid` `getpwnam` `getpwent` | 只有 root 一个账户 |
| `unistd.h` | `getuid` `geteuid` `getgid` `getegid` | 恒 0 |
| `stdlib.h` | `mkstemp` `mkostemp` `mkstemps` `mkdtemp` | `open(O_CREAT|O_EXCL)`，/tmp 是真的 |
| `stdio.h` | `P_tmpdir` | `/tmp` |
| `sys/wait.h` | `WIFEXITED` 一族 | 只是宏；WASI 没有 fork |
| `dsix_fs.c` | `getcwd` `chdir` `realpath` | trap 183 / 12 |

## 链接

- **JS 工具链**：`scripts/build-wasm.mjs` 会把这里所有 `.c` 一起编进每个程序
  （每个工具 +2 KB，省得判断谁需要）。
- **nano**：`scripts/build-nano.mjs` 用同一批源文件链接 ncurses + nano。

## 注意

- `sigset_t` 沿用 wasi-libc 的 1 字节占位类型，集合操作按字节做、越界即忽略。
  反正没有信号会到达。
- `sigaction` 存了但不调用：`SIGWINCH` 因此不会通知全屏程序（改动窗口后按 `^L` 重绘）。
- `realpath` 只做规范化（`//`、`.`、`..`），不解析符号链接——这个 VFS 里没有。
