# 发布视频

产物：`release/DSIX-1.0-Amethyst.mp4`（1920×1080，30 fps，H.264 + AAC，约 80 秒）

## 怎么重新生成

需要：`node`、`ffmpeg`、`playwright`（chromium）、宿主机上的 `python3`，
以及一个跑着的开发服务器（`npm run serve`，默认 :8099）。

```bash
node video/cards.mjs        # 生成 video/cards/{title,end,bg}.png（Chromium 截图）
node video/record-take.mjs  # 录一段连续操作，写 .scratch/video/raw/take.webm + marks.json
ffmpeg -i .scratch/video/raw/take.webm -vf "fps=30,scale=1920:1080" \
       -c:v libx264 -crf 18 -pix_fmt yuv420p .scratch/video/norm/take.mp4
python3 video/music.py 80.47   # 合成配乐 -> .scratch/video/music.wav
python3 video/build.py         # 合成：片头 + 画中画 + 字幕 + 片尾 + 配乐
```

## 配乐

`music.py` 用 numpy 从振荡器合成，没有任何采样或第三方素材：

- 84 BPM，Am9 → Fmaj7 → Cmaj7 → G6 循环，每和弦两小节
- 声部：pad（三层失谐锯齿 + 高八度微光）、拨弦琶音（三角波+三次谐波）、
  根音 sub bass、轻 kick / 闭镲（22.5 s 进入）、两处噪声 riser（22.3 s / 55.2 s）
- 混响是手写的 Schroeder（4 梳状 + 2 全通），不是卷积
- 母带在 ffmpeg 里：`highpass 38 → bass -2dB@300 → treble +4dB@2.8k →
  loudnorm -18 LUFS → 淡入淡出`
- 最终混音约 -19.7 dB 均值 / -4.5 dB 峰值，不会压过讲解

`record-take.mjs` 会把每个场景开始的秒数写进 `marks.json`，`build.py` 用它定位
字幕时间轴——改场景顺序只要改这两个文件，不用手算时间。

## 结构

| 时间 | 内容 |
|---|---|
| 0:00 | 片头：DSIX 1.0 AMETHYST + 假的终端窗口 |
| 0:06 | 启动、motd、`uname -a`、`neofetch` |
| 0:17 | `sleep 60 \| cat &`、`ps`、`^Z`、`jobs` |
| 0:30 | `vi` 里打中文、`:wq`、`cat` |
| 0:43 | 中文文件名、二进制文件、`tar`、`cal 9 1752`、串口标签 |
| 1:01 | 新建 tty2、`cd /tmp`、切回 tty1 `pwd`、`ps` 看到两个 shell |
| 1:14 | 片尾：网址与 "不是虚拟机，没有系统镜像" |

## 注意

- 录制时把终端字号设成 24（`__term.options.fontSize`），1080p 下才看得清
- 多虚拟终端默认是隐藏的，录制脚本用 `?consoles=1` 打开
- 背景音乐是 ffmpeg 用正弦波合成的（A 大三和弦 → 升 F 小和弦），无版权问题
- 片尾/片头的背景图和字体都是本仓库生成/系统自带的 Noto Sans CJK
