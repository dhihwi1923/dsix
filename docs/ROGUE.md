# Rogue 5.4.4：地牢、骷髅和成绩表

> 状态：**能玩**。原版 Rogue 5.4.4（bsd-games 2.17 的 non-free 那半），curses
> 编成 wasm32-wasip1，和 `nano` 用同一份 ncurses。软件包：`rogue_5.4.4.dpk`。

![Rogue 在 DSIX 里](release/rogue-start.png)

| 项 | 值 |
|---|---|
| 版本 | 5.4.4（bsd-games-non-free 2.17） |
| 许可 | BSD-3-Clause（NetBSD 版，Regents） |
| 源码 | `scripts/fetch-rogue.mjs` → `upstream/rogue` |
| 补丁 | `vendor/rogue/rogue-dsix.patch`（2 处） |
| 编出来的 wasm | ~297 KB |
| 包 | `rogue_5.4.4.dpk`，~90 KB |
| 要求 | 24×80 终端 |

```
$ dsixpm install rogue_5.4.4.dpk
$ rogue
```

操作：`hjkl`/方向键移动（`yubn` 斜走），`i` 背包，`>` 下楼，`S` 存档，
`Q` 退出（问 `really quit?`，按 `y`，再按**空格**翻过战绩），`rogue -s` 看排行榜，
`rogue 存档文件` 读档。

## 两处补丁

```diff
-	if (!fork()) {
-		execl(shell, shell, (char *) 0);
-	}
-	wait(&w);
+	/* DSIX: wasm has no fork(2), so the '!' shell escape cannot work. */
+	(void) shell;
+	mvaddstr(0, 0, "No shell available here (wasm cannot fork).");
+	refresh();
+	md_sleep(1);
```
游戏里的 `!`（起个 shell）在 wasm 上不可能实现，改成一行提示。

```diff
 plant_gold(row, col, is_maze)
-	short row, col;
+	int row, col;	/* rogue.h declares (int, int, boolean) */
```
第二处是这次移植里最值得记的一个坑，见下。

## 为什么它一开始会直接 trap

第一版编译通过、`initscr()` 正常、地牢都画出来了，然后在**放金币**的时候
`RuntimeError: unreachable`。加了一堆 `fprintf` 之后定位到 `plant_gold()` 的入口，
但栈回溯指向的函数完全不相干（`is_pack_letter`、`put_stairs`、`unlink`）。

真正的原因：`rogue.h` 里的原型是

```c
void plant_gold(int, int, boolean);      /* boolean 是 #define boolean char */
```

而 `object.c` 里的定义是老式 K&R 写法，参数写成 `short row, col`。C 语言里这属于
函数类型不一致——**在 -O2 下 clang 把这种不匹配的调用编成一个 invalid bitcast 的
thunk，函数体就是一条 `unreachable`**。所以一进 `plant_gold` 就 trap，栈回溯自然
全是垃圾。改成 `int row, col` 与原型一致，问题当场消失；`-O0` 也能"好"，
但那只是巧合。

顺带一提：`machdep.c` 在非 SYSV 系统上忘了 `#include <time.h>` 和 `<fcntl.h>`，
用 `-include time.h -include fcntl.h` 补上（比改源码更小的侵入）。

## 和 DSIX 的配合

- **终端**：rogue 自己 `initscr` + `cbreak`/`noecho`，退出时 `endwin`。终端尺寸
  130×39 时它照样只画左上 24×80——原版就是这样，不是 bug
- **成绩**：`/var/games/rogue.scores`，`flock` 加锁，随持久化保存
- **存档**：`S` 问文件名，写到你给的路径（家目录随备份走）
- **`^C`**：rogue 自己装了 SIGINT 处理器（打断战斗），DSIX 的 `^C` 经内核投递

## 已知限制

- `!`（shell escape）不可用，原因见上
- 只支持 24×80 的游戏区域（上游设计），更大的终端不会自动放大
- 没有声音（`sound_bell` 走 curses `beep`，主机没配 bell 就是静音）

## 测试

`test/rogue.mjs`：装包 → 开局（状态行/`@`/房间/属性）→ 终端进 raw → 走四步 →
背包 → `Q`/`y`/空格退出 → 成绩文件落盘 → `rogue -s` 排行榜 → `S` 存档 →
重开读档 → 卸包。截图：`test/rogue-start.png`、`test/rogue-inventory.png`、
`test/rogue-scores.png`。
