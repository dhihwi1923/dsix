#!/usr/bin/env python3
"""Synthesize the soundtrack for the release video.

No samples, no third-party licensing: pads, a plucked arpeggio, a sub bass
and a light kit are all generated from oscillators, then run through a
small Schroeder reverb.  Written to .scratch/video/music.wav.
"""
import numpy as np, wave, os, sys

SR = 48000
DUR = float(sys.argv[1]) if len(sys.argv) > 1 else 80.5
N = int(DUR * SR)
t = np.arange(N) / SR

def midi_hz(m):
    return 440.0 * 2 ** ((m - 69) / 12.0)

def env_adsr(n, a, d, s_level, r, sr=SR):
    a_n, d_n, r_n = int(a * sr), int(d * sr), int(r * sr)
    e = np.ones(n, dtype=np.float32)
    a_n = min(a_n, n)
    if a_n:
        e[:a_n] = np.linspace(0, 1, a_n) ** 1.5
    d_end = min(a_n + d_n, n)
    if d_end > a_n:
        e[a_n:d_end] = 1 + (s_level - 1) * np.linspace(0, 1, d_end - a_n)
    e[d_end:] = s_level
    if r_n:
        r_start = max(0, n - r_n)
        e[r_start:] *= np.linspace(1, 0, n - r_start) ** 1.5
    return e

def saw(freq, n, detune=0.0, phase=0.0):
    x = (freq * (1 + detune)) * np.arange(n) / SR + phase
    return (2 * (x % 1.0) - 1).astype(np.float32)

def lowpass(x, cutoff):
    """one-pole lowpass, block-recursive"""
    a = np.exp(-2 * np.pi * cutoff / SR)
    y = np.empty_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc = (1 - a) * x[i] + a * acc
        y[i] = acc
    return y

def comb(x, delay, g):
    d = int(delay * SR)
    y = x.copy()
    for s in range(0, len(x), d):
        e = min(s + d, len(x))
        if s >= d:
            y[s:e] += g * y[s - d:e - d]
    return y

def allpass(x, delay, g):
    d = int(delay * SR)
    y = np.zeros_like(x)
    for s in range(0, len(x), d):
        e = min(s + d, len(x))
        y[s:e] = -g * x[s:e]
        if s >= d:
            y[s:e] += x[s - d:e - d] + g * y[s - d:e - d]
    return y

def reverb(x, wet=0.28):
    c = (comb(x, 0.0297, 0.75) + comb(x, 0.0371, 0.72) +
         comb(x, 0.0411, 0.70) + comb(x, 0.0437, 0.68)) * 0.25
    c = allpass(c, 0.0050, 0.5)
    c = allpass(c, 0.0017, 0.5)
    return (1 - wet) * x + wet * c

# ---- harmony ------------------------------------------------------------
# two bars per chord, 84 bpm
BPM = 84.0
beat = 60.0 / BPM
bar = 4 * beat
chords = [
    ('Am9',   [57, 60, 64, 71], 45),   # A3 C4 E4 B4, bass A2
    ('Fmaj7', [53, 57, 60, 64], 41),   # F3 A3 C4 E4, bass F2
    ('Cmaj7', [48, 52, 55, 59], 36),   # C3 E3 G3 B3, bass C2
    ('G6',    [55, 59, 62, 64], 43),   # G3 B3 D4 E4, bass G2
]
bar_len = 2 * bar
total_bars = int(np.ceil(DUR / bar))
prog = [chords[(b // 2) % 4] for b in range(total_bars)]

pad = np.zeros(N, dtype=np.float32)
arp = np.zeros(N, dtype=np.float32)
bass = np.zeros(N, dtype=np.float32)
kick = np.zeros(N, dtype=np.float32)
hat  = np.zeros(N, dtype=np.float32)
rng = np.random.default_rng(7)

def add(buf, start, sig, gain=1.0):
    s = int(start * SR)
    if s >= N: return
    e = min(s + len(sig), N)
    buf[s:e] += sig[:e - s] * gain

for b in range(total_bars):
    name, notes, root = prog[b]
    start = b * bar
    dur = min(bar * 2, DUR - start)
    if dur <= 0: break
    n = int(dur * SR)

    # pad: three detuned saws, slow attack, lowpassed later
    if start < DUR:
        v = np.zeros(n, dtype=np.float32)
        for m in notes:
            f = midi_hz(m)
            v += saw(f, n, -0.004) + saw(f, n, 0.0) + saw(f, n, 0.005)
        v /= (len(notes) * 3)
        env = env_adsr(n, a=1.1, d=0.6, s_level=0.75, r=1.6)
        add(pad, start, v * env, 0.55)
        # a quiet octave-up layer keeps the pad audible on small speakers
        v2 = np.zeros(n, dtype=np.float32)
        for m in notes:
            v2 += saw(midi_hz(m + 12), n) + saw(midi_hz(m + 12), n, 0.004)
        v2 /= (len(notes) * 2)
        add(pad, start, lowpass(v2 * env, 5200), 0.18)

    # sub bass on beats 1 and 3
    f = midi_hz(root)
    for k in (0, 2):
        st = start + k * beat
        if st >= DUR: continue
        nb = int(beat * 0.9 * SR)
        x = np.sin(2 * np.pi * f * np.arange(nb) / SR).astype(np.float32)
        x *= env_adsr(nb, 0.01, 0.05, 0.8, 0.25)
        add(bass, st, x, 0.42)

    # arpeggio: 8th notes, root-5th-7th-3rd up and back
    seq = [notes[0], notes[2], notes[3], notes[1], notes[3], notes[2], notes[1], notes[0]]
    if start >= 5.4:                          # pad alone for the opening
        for k in range(8):
            st = start + k * beat / 2
            if st >= DUR: break
            m = seq[k % len(seq)] + 12
            f = midi_hz(m)
            na = int(beat * 0.55 * SR)
            ph = np.arange(na) / SR
            tri = 2 * np.abs(2 * ((f * ph) % 1.0) - 1) - 1
            x = (0.6 * tri + 0.5 * np.sin(2 * np.pi * f * ph) +
                 0.25 * np.sin(2 * np.pi * 3 * f * ph)).astype(np.float32)
            x *= env_adsr(na, 0.004, 0.10, 0.25, 0.12)
            add(arp, st, x, 0.34)

# ---- drums (enter at 22.5 s) -------------------------------------------
kit_start = 22.5
nb_beats = int((DUR - kit_start) / beat)
for k in range(nb_beats):
    st = kit_start + k * beat
    if st > DUR - 4: break
    nk = int(0.28 * SR)
    ph = np.arange(nk) / SR
    f = 120 * np.exp(-ph * 28) + 46
    x = np.sin(2 * np.pi * np.cumsum(f) / SR).astype(np.float32)
    x *= np.exp(-ph * 12)
    add(kick, st, x, 0.55)
    # offbeat hat
    sh = st + beat / 2
    if sh < DUR:
        nh = int(0.06 * SR)
        xh = rng.normal(0, 1, nh).astype(np.float32)
        xh = np.diff(xh, prepend=0).astype(np.float32) * np.exp(-np.arange(nh) / (0.012 * SR))
        add(hat, sh, xh, 0.16)

# ---- transitions: a short noise riser into the two bigger sections -------
for cue in (22.3, 55.2):
    n = int(1.6 * SR)
    x = rng.normal(0, 1, n).astype(np.float32)
    x = np.diff(x, prepend=0).astype(np.float32)          # crude highpass
    x *= np.linspace(0, 1, n) ** 2.2                        # rising
    x = lowpass(x, 6000)
    add(arp, cue, x, 0.10)

# ---- mixing -------------------------------------------------------------
pad = lowpass(pad, 1800)
arp = lowpass(arp, 3600)
music = pad * 0.9 + arp * 1.0 + bass * 1.0 + kick * 0.8 + hat * 0.7

# opening filter sweep: quiet the first seconds
fade_in = np.clip(t / 3.0, 0, 1) ** 0.8
music *= fade_in

music = reverb(music, wet=0.26)

# soft clip + normalize, then a gentle fade at the very end
music = np.tanh(music * 1.15) * 0.85
peak = float(np.max(np.abs(music))) or 1.0
music = (music / peak) * 0.89
end = int((DUR - 3.5) * SR)
if end < N:
    ramp = np.linspace(1, 0, N - end) ** 1.4
    music[end:] *= ramp

# pad to exact length (safety)
music = music[:N]
if len(music) < N:
    music = np.pad(music, (0, N - len(music)))

stereo = np.stack([music, np.roll(music, int(0.011 * SR))], axis=1)
pcm = (np.clip(stereo, -1, 1) * 32767).astype('<i2')

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..',
                   '.scratch/video/music.wav')
out = os.path.abspath(out)
with wave.open(out, 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print('wrote', out, os.path.getsize(out) / 1e6, 'MB')
