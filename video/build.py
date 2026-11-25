#!/usr/bin/env python3
# Cut the release video: title card, one continuous terminal take (with
# captions placed from the recorded scene marks), end card, ambient bed.
#
#   node video/cards.mjs        # renders video/cards/*.png
#   node video/record-take.mjs  # records .scratch/video/raw/take.webm
#   python3 video/build.py      # -> .scratch/video/DSIX-1.0-Amethyst.mp4
import json, os, subprocess

ROOT = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.abspath(os.path.join(ROOT, '..', '.scratch/video'))
NORM = os.path.join(WORK, 'norm')
CARDS = os.path.join(ROOT, 'cards')
OUT = os.path.join(WORK, 'DSIX-1.0-Amethyst.mp4')
FONT = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'

marks = json.load(open(os.path.join(WORK, 'marks.json')))
TAKE = float(marks['end'])
TITLE, END, XF = 6.5, 6.5, 0.5

def probe(p):
    return float(subprocess.check_output(
        ['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', p]).strip())

take_dur = probe(os.path.join(NORM, 'take.mp4'))
title_end = TITLE
offset1 = TITLE - XF                       # take starts here on the master timeline
offset2 = offset1 + take_dur - XF          # end card starts here
total = offset2 + END

captions = [
    ('s1', '内核、shell、编辑器、工具链 —— 全部是 JavaScript'),
    ('s2', '每个进程一个 Web Worker：真管道、真 fork、真作业控制'),
    ('s3', 'vi、awk、tar …… 日常命令在这里也是日常命令'),
    ('s4', '中文、二进制、1752 年的历法，都是真的'),
    ('s5', '多虚拟终端：同一个内核，另一块屏幕'),
]
order = [c[0] for c in captions] + ['end']

filters = []
for key, text in captions:
    start = offset1 + float(marks[key]) + 0.7
    nxt = order[order.index(key) + 1]
    stop = offset1 + float(marks[nxt]) - 0.7
    t = text.replace('\\', r'\\').replace(':', r'\:').replace("'", r"\'")
    filters.append(
        f"drawtext=fontfile={FONT}:text='{t}':fontsize=34:fontcolor=white@0.96:"
        f"box=1:boxcolor=0x05070a@0.75:boxborderw=18:x=118:y=1012:"
        f"enable='between(t,{start:.2f},{stop:.2f})'"
    )
filters.append('fade=t=in:st=0:d=0.7')
filters.append(f'fade=t=out:st={total-1.4:.2f}:d=1.4')

W, H = 1690, 950          # inset size for the screencast
X, Y = 115, 40
graph = f'''
[0:v]fps=30,format=yuv420p,settb=AVTB[v0];
[1:v]fps=30,scale={W}:{H}:flags=lanczos,setsar=1[vid];
[2:v]fps=30,format=yuv420p[bg];
[bg][vid]overlay={X}:{Y}:shortest=1,
  drawbox=x={X-2}:y={Y-2}:w={W+4}:h={H+4}:color=0x39424a@0.9:t=2,
  format=yuv420p,settb=AVTB[v1];
[3:v]fps=30,format=yuv420p,settb=AVTB[v2];
[v0][v1]xfade=transition=fade:duration={XF}:offset={offset1:.3f}[vx1];
[vx1][v2]xfade=transition=fade:duration={XF}:offset={offset2:.3f}[vx2];
[vx2]{",".join(filters)}[vout];
[4:a]volume=1.0[a1];
[5:a]volume=1.0[a2];
[a1][a2]acrossfade=d=6:c1=tri:c2=tri,tremolo=f=0.10:d=0.30,lowpass=f=1500,volume=1.15,
afade=t=in:st=0:d=3,afade=t=out:st={total-4:.2f}:d=4[aout]
'''
path = os.path.join(WORK, 'build.filter')
open(path, 'w').write(graph)
print(f'take {take_dur:.2f}s, total {total:.2f}s')

subprocess.run([
    'ffmpeg', '-v', 'warning', '-y',
    '-loop', '1', '-t', str(TITLE), '-i', os.path.join(CARDS, 'title.png'),
    '-i', os.path.join(NORM, 'take.mp4'),
    '-loop', '1', '-t', str(take_dur + 1), '-i', os.path.join(CARDS, 'bg.png'),
    '-loop', '1', '-t', str(END), '-i', os.path.join(CARDS, 'end.png'),
    '-f', 'lavfi', '-t', '46', '-i',
    "aevalsrc='0.09*sin(2*PI*110*t)+0.06*sin(2*PI*164.81*t)+0.045*sin(2*PI*277.18*t)':s=48000",
    '-f', 'lavfi', '-t', '46', '-i',
    "aevalsrc='0.09*sin(2*PI*92.5*t)+0.06*sin(2*PI*138.59*t)+0.045*sin(2*PI*220*t)':s=48000",
    '-/filter_complex', path,
    '-map', '[vout]', '-map', '[aout]',
    '-t', f'{total:.2f}',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
    OUT,
], check=True)
print('wrote', OUT, round(os.path.getsize(OUT) / 1e6, 2), 'MB')
