"""
Beat grid and loudness profile of the music tracks (run with the promo venv: needs numpy; ffmpeg decodes).
  D:/RelicsnRockets/promo/.venv/Scripts/python.exe promo/audio/beats.py
Writes D:/RelicsnRockets/promo/audio/beats.json:
  {track: {duration, bpm, offset, beats_per_bar_guess, loud: [[start, end], ...], rms: [dB per second]}}
`offset` = time of the first beat; beat n is at offset + n * 60 / bpm. The edit uses it to put cuts on beats.
"""
import json, subprocess, sys
import numpy as np

FFMPEG = r"C:\Users\lauer\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.1-full_build\bin\ffmpeg.exe"
IN = r"D:\RelicsnRockets\rnr_artwork\input"
OUT = r"D:\RelicsnRockets\promo\audio\beats.json"
TRACKS = {
    "stone": ("jakob_welik-whispers-of-the-stone-age-hall-track-43-509318.mp3", (70, 100)),
    "medieval": ("tunetank-medieval-waltz-music-412748.mp3", (85, 115)),
    "renaissance": ("57592395-renaissance-style-acoustic-guitar-603684.mp3", (65, 100)),
    "industrial": ("bransboynd-melodic-techno-405050-industrialmodern.mp3", (110, 130)),
    "future": ("alexzavesa-techno-dynamic-60s-644838-future.mp3", (120, 145)),
}
SR = 22050
HOP = 256


def decode(path):
    raw = subprocess.run([FFMPEG, "-v", "error", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


def onset_env(x):
    n = 1024
    win = np.hanning(n)
    frames = 1 + (len(x) - n) // HOP
    idx = np.arange(n)[None, :] + HOP * np.arange(frames)[:, None]
    spec = np.abs(np.fft.rfft(x[idx] * win, axis=1))
    flux = np.maximum(0, np.diff(np.log1p(10 * spec), axis=0)).sum(axis=1)
    return flux / (flux.max() or 1)


def analyse(name, file, bpm_range):
    x = decode(f"{IN}\\{file}")
    env = onset_env(x)
    fps = SR / HOP
    best = (0, None, 0)
    for bpm in np.arange(bpm_range[0], bpm_range[1] + 0.01, 0.25):
        period = fps * 60 / bpm
        for ph in np.arange(0, period, 0.5):
            pos = np.arange(ph, len(env) - 1, period)
            score = env[np.round(pos).astype(int)].mean()
            if score > best[0]:
                best = (score, bpm, ph / fps)
    _, bpm, offset = best
    sec = len(x) // SR
    rms = [float(20 * np.log10(np.sqrt(np.mean(x[i * SR:(i + 1) * SR] ** 2)) + 1e-9)) for i in range(sec)]
    loud_thr = max(rms) - 6
    loud, start = [], None
    for i, v in enumerate(rms):
        if v >= loud_thr and start is None: start = i
        if v < loud_thr and start is not None: loud.append([start, i]); start = None
    if start is not None: loud.append([start, sec])
    return {"duration": round(len(x) / SR, 2), "bpm": round(float(bpm), 2), "offset": round(float(offset), 3), "loud": loud, "rms": [round(v, 1) for v in rms]}


out = {n: analyse(n, f, r) for n, (f, r) in TRACKS.items()}
json.dump(out, open(OUT, "w"), indent=1)
for n, v in out.items():
    print(n, v["duration"], "s", v["bpm"], "BPM, first beat", v["offset"], "loud", v["loud"][:6])
