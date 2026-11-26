#!/usr/bin/env python3
"""Kinetic cut: beat-locked shots, punch-ins, chapter tags, captions.

Music is the provided track (0..62 s); the cut points land on the bar grid
(143.5 BPM -> 0.418 s/beat, 1.672 s/bar) and the title slams on the drop
at 20.27 s.
"""
import json, os, subprocess, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.abspath(os.path.join(ROOT, '..', '.scratch/video'))
CARDS = os.path.join(ROOT, 'cards')
SHOTS = os.path.join(WORK, 'shots')
TAKE = os.path.join(WORK, 'norm/take.mp4')
MUSIC = os.path.join(WORK, 'music.mp3')
OUT = os.path.join(WORK, 'DSIX-1.0-Amethyst.mp4')

F_CN = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'
F_MONO = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'

BAR = 1.672
DROP = 20.27

marks = json.load(open(os.path.join(WORK, 'marks.json')))

def esc(t):
    return t.replace('\\', r'\\').replace(':', r'\:').replace("'", r"\'").replace('%', r'\%')

def tag(text):
    return (f"drawtext=fontfile={F_CN}:text='{esc(' '.join(text))}':fontsize=20:"
            f"fontcolor=white@0.45:x=142:y=850")

def caption(text):
    return (f"drawtext=fontfile={F_CN}:text='{esc(text)}':fontsize=50:fontcolor=white@0.97:"
            f"shadowcolor=black@0.75:shadowx=0:shadowy=3:x=142:y=904")

ACCENT = (f"drawbox=x=108:y=898:w=6:h=76:color=0xb79cff@0.95:t=fill")

# (name, kind, source, start, dur, chapter, caption)
SHOT_LIST = [
    ('00-cold',    'card', 'cold.png',   0, 5.02, '', ''),
    ('01-boot',    'take', None,         0.8, 5.02, '01 / 开机', '需要 1 秒，和一次刷新'),
    ('02-stat1',   'card', 'stat1.png',  0, 3.34, '', ''),
    ('03-stat2',   'card', 'stat2.png',  0, 3.34, '', ''),
    ('04-tension', 'card', 'tension.png',0, 3.55, '', ''),
    ('05-title',   'card', 'title.png',  0, 3.34, '', ''),
    ('06-system',  'take', None,         8.4, 3.34, '02 / 系统', '内核、shell、工具链，全是 JavaScript'),
    ('07-procs',   'take', None,         15.0, 3.34, '03 / 进程', '每个进程，一个 Web Worker'),
    ('08-vi',      'take', None,         27.6, 5.02, '04 / 编辑器', 'vi 里可以打中文，存成 UTF-8'),
    ('09-files',   'take', None,         46.4, 5.02, '05 / 文件', 'tar 里的中文、二进制，和 1752 年的历法'),
    ('10-tabs',    'take', None,         57.0, 5.02, '06 / 终端', '同一个内核，两块屏幕'),
    ('11-stat3',   'card', 'stat3.png',  0, 3.34, '', ''),
    ('12-quote',   'card', 'quote.png',  0, 3.34, '', ''),
    ('13-stat4',   'card', 'stat4.png',  0, 3.34, '', ''),
    ('14-end',     'card', 'end.png',    0, 5.02, '', ''),
]

def run(cmd):
    subprocess.run(cmd, check=True)

os.makedirs(SHOTS, exist_ok=True)
for f in os.listdir(SHOTS):
    os.remove(os.path.join(SHOTS, f))

total = sum(s[4] for s in SHOT_LIST)
print('timeline', round(total, 2), 's (music drop at', DROP, 's)')

for i, (name, kind, card, start, dur, chap, cap) in enumerate(SHOT_LIST):
    out = os.path.join(SHOTS, f'{i:02d}-{name}.mp4')
    warm = 0.25 if i > 0 else 0.0          # tiny zoom-in on every cut
    if kind == 'take':
        # punch in: scale up 25%, then drift the crop window
        src = ['-ss', str(start), '-t', str(dur), '-i', TAKE]
        # no zoom on the app: cropping the browser chrome looked broken;
        # the motion comes from the terminal itself
        vf = "scale=1920:1080:flags=lanczos"
    else:
        src = ['-loop', '1', '-t', str(dur), '-i', os.path.join(CARDS, card)]
        z = 1.06
        vf = (f"scale={int(1920*z)}:{int(1080*z)}:flags=lanczos,"
              f"crop=1920:1080:x='(in_w-1920)*(0.5+0.5*t/{dur})':"
              f"y='(in_h-1080)/2':exact=1")

    filters = [vf]
    if chap:
        filters.append(tag(chap))
        filters.append(ACCENT)
        filters.append(caption(cap))
    if name == '00-cold':
        filters.append("drawtext=fontfile=" + F_MONO +
                       ":text='_':fontsize=44:fontcolor=0xb79cff:x=590:y=470:"
                       "enable='lt(mod(t,1.1),0.55)'")
    if name == '05-title':
        # slam in from white on the drop
        filters.append("fade=t=in:st=0:d=0.08:color=0xd8ccff")
    if i == 0:
        filters.append("fade=t=in:st=0:d=0.5")
    if name == '14-end':
        filters.append(f"fade=t=out:st={dur-0.7:.2f}:d=0.7")
    filters.append("fps=30,format=yuv420p,setsar=1")

    run(['ffmpeg', '-v', 'error', '-y'] + src +
        ['-vf', ','.join(filters), '-t', f'{dur:.3f}',
         '-c:v', 'libx264', '-preset', 'medium', '-crf', '16',
         '-pix_fmt', 'yuv420p', '-r', '30', '-an', out])
    print('shot', name, dur)

# concat
lst = os.path.join(SHOTS, 'list.txt')
with open(lst, 'w') as f:
    for i, s in enumerate(SHOT_LIST):
        f.write(f"file '{os.path.join(SHOTS, f'{i:02d}-{s[0]}.mp4')}'\n")
joined = os.path.join(WORK, 'joined.mp4')
run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', lst,
     '-c', 'copy', joined])

# audio: the track from 0, cut to length, fade out
fade_at = total - 2.6
run(['ffmpeg', '-v', 'error', '-y', '-i', joined, '-i', MUSIC,
     '-filter_complex',
     f"[1:a]atrim=0:{total:.3f},asetpts=PTS-STARTPTS,"
     f"afade=t=in:st=0:d=0.6,afade=t=out:st={fade_at:.2f}:d=2.6,"
     f"loudnorm=I=-16:TP=-1.5:LRA=11[a]",
     '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
     '-movflags', '+faststart', '-t', f'{total:.3f}', OUT])
print('wrote', OUT, round(os.path.getsize(OUT) / 1e6, 2), 'MB')
