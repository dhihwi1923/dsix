# 发布视频（kinetic cut）

产物：`release/DSIX-1.0-Amethyst.mp4` — 1920×1080 / 30fps / **60 秒**

## 结构（卡点剪辑）

音乐：`You Will Be Perfect`（用户提供），143.5 BPM，drop 在 20.27 s。
小节 = 1.672 s，所有切点都落在小节线上。

| 时间 | 画面 | 说明 |
|---|---|---|
| 0:00 | 冷开场：`> dsix boot` + 闪烁光标 | 只留黑底与一行字 |
| 0:05 | 真机启动（motd） | 章节 01 / 开机 |
| 0:10 | 大字卡 `1 秒` | 没有系统镜像 |
| 0:13 | 大字卡 `7 MB` | 整个系统一个 ZIP |
| 0:16 | 黑场 `不是虚拟机。` | 憋 3.5 s 等 drop |
| **0:20.27** | **DSIX 标题 + 淡紫闪白** | 正好卡在 drop |
| 0:23 | neofetch | 02 / 系统 |
| 0:26 | ps 进程表 | 03 / 进程 |
| 0:30 | vi 打中文 | 04 / 编辑器 |
| 0:35 | tar 中文文件名 + 二进制 + cal 1752 | 05 / 文件 |
| 0:40 | 新建 tty2 | 06 / 终端 |
| 0:45 | 大字卡 `156` 个命令 | — |
| 0:48 | `它现在就在你的浏览器里。` | — |
| 0:52 | 大字卡 `25` 套测试 | — |
| 0:55 | 片尾：网址 | 淡出 |

## 重新生成

```bash
node video/cards.mjs         # 标题/片尾/背景（含真实 git hash）
node video/cards2.mjs        # 冷开场、三张大字卡、金句卡
node video/record-take.mjs   # 一段连续操作 -> take.webm + marks.json
ffmpeg -i .scratch/video/raw/take.webm -vf "fps=30,scale=1920:1080" \
       -c:v libx264 -crf 18 -pix_fmt yuv420p .scratch/video/norm/take.mp4
python3 video/make-film.py   # 卡点剪辑 + 章节字幕 + 混音 -> release 里的 mp4
```

`make-film.py` 顶部的 `SHOT_LIST` 就是镜头表：`(名字, 类型, 素材, 入点, 时长, 章节, 字幕)`，
改时间轴只改这一张表；`marks.json` 是录制时记下的场景时间。

## 说明

- 配乐是用户提供的现成曲目（Portal 2 OST）。发布到 B 站时可能被 Content ID 识别，
  视用途可能需要静音或替换——替换只需改 `make-film.py` 里的 `MUSIC` 常量。
- 画面里的终端字号是 24，录制时临时调大，1080p 下才看得清。
- 多虚拟终端默认隐藏，录制脚本用 `?consoles=1` 打开。
