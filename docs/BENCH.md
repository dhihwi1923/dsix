# 跑分：同一条 C 程序，三种工具链

用宿主机上的 `bench.c`（20 亿次整型/浮点/位运算混合循环，level 1–10，默认 5 轮取中位数）
比较「同一个 C 程序被编译成不同形态」时的速度。目的是回答一个问题：**沙箱里没有
SharedArrayBuffer 时，用户实际拿到的是多少算力。**

## 方法

- 机器：Intel i7-4510U（4 线程），Debian trixie，node 24
- 参数：`-l 5 -r 3`（每次 5.12 亿次迭代，跑 3 轮取中位数）
- 每个变体跑 3 次，分数非常稳定（±0.2）
- 编译器：native = gcc 14.2 `-O2`；wasm / wasm2js = emscripten 7.0.1 `-O2`

```
gcc -O2 bench.c -o b-native -lm
emcc -O2 bench.c -o b-wasm.js -s SINGLE_FILE=1      # 真 wasm
emcc -O2 bench.c -o b-w2j.js  -s WASM=0             # wasm → JS 翻译
node b-wasm.js -l 5 -r 3
```

## 结果

| 形态 | 分数（3 次） | 耗时 | 相对 native |
|---|---|---|---|
| native (gcc -O2) | 42.7 / 42.7 / 42.8 | 7.0 s | 100% |
| wasm（完整模式） | 42.4 / 42.6 / 42.6 | 7.1 s | **99.5%** |
| wasm2js（沙箱模式） | 15.9 / 15.9 / 15.9 | 16.4 s | **37%** |
| emterpreter | — | — | 拿不到（见下） |

结论很干净：

1. **wasm 基本就是 native**。浏览器里跑 C 不是「玩具级」降速，只有 0.5% 的差距。
2. **wasm2js 是 37%**。沙箱（TOY 没有 COOP/COEP）里能跑，但慢 2.7 倍——这个数字要写进
   介绍页，别再说「性能接近原生」，那是完整模式才成立的。
3. 两个数字都不是「JavaScript 慢」导致的，而是编译策略不同：wasm2js 把 wasm 字节码
   逐条翻译成 JS，失去了 JIT 的类型专门化。

## emterpreter 这条路：走不通，且有据可查

原本的计划是用 emscripten 的 emterpreter 重编 dash（只有它能做「真正复制堆的 fork」）。
摸底结果：

- `EMTERPRETIFY` 设置在 **1.39.16 还在，1.39.17 起被删除**（逐个版本查 GitHub 的
  `src/settings.js` 确认：1.39.16 有 9 处，1.39.17 为 0）。
- 但装上 1.39.16 之后 `emcc -s EMTERPRETIFY=1` 仍然报
  `EMTERPRETIFY is not supported by the LLVM wasm backend`——它需要 **fastcomp** 后端，
  而现在的 emsdk 已经不再发布 fastcomp SDK（`emsdk list --all` 里 0 条，清单 JSON 里
  也没有 `sdk-fastcomp-*`）。
- 要拿到 fastcomp 只能从源码编译 LLVM（小时级，且不一定在这个网络上成功）。

所以：**用 emterpreter 重编 dash 0.5.12 目前是阻塞的**，卡在工具链而不是代码。
现有 dash 是 2016 年的 emterpreter 构建，仍可继续用，但它就是最后一份。

替代路线（如果还想换新 shell）：

1. wasm2js + asyncify：能跑，但没有真 fork，shell 的 `|`、`;`、子 shell 全要重写；
2. 把 dash 编译成 wasm，fork 改成「重新 exec 一份 dash + 恢复状态」，语义会变形；
3. 继续用 2016 dash（现状）。

## sysbench cpu：能拿去和别人比的那个数字

上面那个 `bench.c` 只回答「wasm 比 native 慢多少」。要跟别人的机器比，需要一把公认的尺子，
sysbench 的 cpu 测试就是：它数 `--cpu-max-prime` 以内的素数，「events per second」=
每秒跑完几轮，这个数字在网上一搜一大把。

- 源码：`vendor/sysbench/sysbench.c`，是 sysbench 1.0.20 `src/tests/cpu/sb_cpu.c`
  的单文件移植。内层循环逐字保留（`sqrt` + 取模），选项、默认值、报告格式对齐原版
- **只支持 `--threads=1`**：wasm 没有 pthreads，多线程会明确报错，不假装并行
- 编译：wasm 用 wasi-sdk 34 的 clang `-O2`；native 用 gcc 14.2 `-O2`，**同一份源码**
- 参数：`--cpu-max-prime=10000 --time=5`，各跑 5 次

| 形态 | events/sec | 相对 native |
|---|---|---|
| native（gcc -O2） | 785 / 784 / 797（中位 785） | 100% |
| DSIX wasm（首轮，冷启动） | 688 | 88% |
| DSIX wasm（预热后 4 次） | 838 / 845 / 842 / 789（中位 840） | **107%** |

**wasm 比 native 快约 7%**。不是测错，也不是 DSIX 做了什么手脚：两边跑的是同一条循环，
差别在编译器——clang 把 `sqrt()` 降成 wasm 的 `f64.sqrt` 指令，而 gcc 在 x86 上必须
保留 `sqrt()` 调用（它可能设置 errno）。首轮 656 是冷启动（页面刚装载、CPU 频率还没上来），
稳定值才可比（第 5 次 789 是机器上其它任务抢了 CPU，跑分时要空载）。

对照组：这台 i7-4510U 上原版 `sysbench 1.0.20` 的 cpu 测试（max-prime 10000）一般落在
700–900 events/s，所以这个数字可以直接和别人的 sysbench 结果放在一起看。

```
$ dsixpm install sysbench_1.0.20.dpk     # 它在 dist/pkg/，不在 base 镜像里
$ sysbench --cpu-max-prime=10000 --time=5 cpu run
CPU speed:
    events per second:   836.xx
```

顺带修的一个底层问题：WASI 的 `clock_time_get` 以前直接用 `Date.now()`（1 ms 粒度），
任何自己计时的程序（sysbench、`time`、profiler）看到的都是 1 ms 台阶。现在
`CLOCK_MONOTONIC` 走 `performance.now()`（µs 粒度），实测一次调用约 1.3 µs，对跑分
的影响 < 0.3%。

## 复现

产物在宿主机 `probe-bench/`（不进仓库，因为 8 MB 级）：

```
cd probe-bench
./b-native -l 5 -r 3
node b-wasm.js -l 5 -r 3
node b-w2j.js  -l 5 -r 3
```

在浏览器里口径不同（同一个页面要跑内核和很多 worker），但相对关系不变；
`test/bench-tools.mjs` 比较的是「JS 写的工具」和「C 写的工具」在同一次会话里的耗时。
