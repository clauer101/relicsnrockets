"""Sound of the siege film: the medieval track of the promo plus synthetic effects (horn, hooves, catapults, impacts).

    python promo/siege/sound.py <ffmpeg> <music.mp3> <out.wav>

All effects are generated here, no samples. Times are film seconds; they follow the cuts in shots.js.
"""
import json
import subprocess
import sys

import numpy as np

SR = 48000
LEN = 20.0
N = int(SR * LEN)
rng = np.random.default_rng(7)
bed = np.zeros((N, 2))


def band(x, lo, hi):
    f = np.fft.rfft(x)
    q = np.fft.rfftfreq(len(x), 1 / SR)
    f *= 1 / (1 + (np.maximum(q, 1e-3) / hi) ** 6) * (1 / (1 + (lo / np.maximum(q, 1e-3)) ** 6))
    return np.fft.irfft(f, len(x))


def put(x, t, gain=1.0, pan=0.0):
    i = int(t * SR)
    if i < 0:
        x, i = x[-i:], 0
    x = x[: max(0, N - i)]
    a = (pan + 1) * np.pi / 4
    bed[i:i + len(x), 0] += x * gain * np.cos(a) * 1.2
    bed[i:i + len(x), 1] += x * gain * np.sin(a) * 1.2


def tt(d):
    return np.arange(int(SR * d)) / SR


def noise(d, lo, hi):
    x = band(rng.standard_normal(int(SR * d)), lo, hi)
    return x / (np.abs(x).max() + 1e-9)


def boom(size=1.0):
    t = tt(2.2)
    low = np.sin(2 * np.pi * (34 * t + 60 * (1 - np.exp(-t * 9)) / 9)) * np.exp(-t * 2.6)
    crack = noise(2.2, 300, 5000) * np.exp(-t * 16) * 0.7
    rubble = noise(2.2, 90, 1400) * np.exp(-t * 3.2) * np.minimum(1, t * 14) * 0.5
    return np.tanh((low * 1.2 + crack + rubble) * 1.3 * size)


def launch():
    t = tt(1.1)
    creak = np.sin(2 * np.pi * (90 + 50 * t) * t) * noise(1.1, 200, 1800) * np.exp(-((t - 0.12) / 0.08) ** 2)
    thunk = np.sin(2 * np.pi * 72 * t) * np.exp(-((t - 0.3).clip(0)) * 16) * (t > 0.3)
    whoosh = noise(1.1, 250, 2400) * np.exp(-((t - 0.5) / 0.2) ** 2) * 0.6
    return creak * 0.5 + thunk * 0.9 + whoosh


def arrow():
    d = rng.uniform(0.25, 0.45)
    t = tt(d)
    return noise(d, 1400, 7000) * np.sin(np.pi * t / d) ** 2


def horn(d=1.75):
    t = tt(d)
    f = 146.8 * (1 + 0.5 * (t > 0.42) * np.minimum(1, (t - 0.42).clip(0) * 14)) * (1 + 0.004 * np.sin(2 * np.pi * 5.2 * t) * (t > 0.7))
    ph = 2 * np.pi * np.cumsum(f) / SR
    env = np.minimum(1, t * 14) * np.minimum(1, (d - t) * 5)
    bright = 0.35 + 0.65 * np.minimum(1, t * 3)
    x = sum(np.sin(ph * k + k * 0.3) * bright ** (k - 1) / k ** 1.05 for k in range(1, 14))
    x = x / np.abs(x).max() * env + noise(d, 500, 3000) * env * 0.03
    # echo of the valley
    out = np.zeros(int(SR * (d + 1.8)))
    for dl, g in [(0, 1), (0.31, 0.32), (0.58, 0.22), (0.93, 0.14), (1.4, 0.08)]:
        i = int(dl * SR)
        out[i:i + len(x)] += x * g
    return out


def hoof():
    t = tt(0.13)
    f = rng.uniform(62, 105)
    return (np.sin(2 * np.pi * f * t) * np.exp(-t * 42) + noise(0.13, 200, 1700) * np.exp(-t * 60) * 0.45) * rng.uniform(0.5, 1)


def tumble():
    t = tt(0.3)
    return np.sin(2 * np.pi * rng.uniform(80, 150) * t) * np.exp(-t * 22) + noise(0.3, 300, 3500) * np.exp(-t * 26) * 0.6


def coin():
    t = tt(0.5)
    f = rng.uniform(3200, 5200)
    return (np.sin(2 * np.pi * f * t) + 0.6 * np.sin(2 * np.pi * f * 1.51 * t)) * np.exp(-t * 15)


# marching army and distant battle under the siege, wind in the hills afterwards
t = np.arange(N) / SR
siege = np.interp(t, [0, 0.8, 3.6, 10.5, 10.9, 15.5, 16, 17.3, 18], [0, 0.6, 1, 1, 0.12, 0.2, 0.9, 0.7, 0])
rumble = noise(LEN, 40, 260) * (0.7 + 0.3 * np.sin(2 * np.pi * 1.9 * t) ** 2)
shouts = noise(LEN, 380, 1500) * (0.5 + 0.5 * np.abs(noise(LEN, 0.5, 5)))
for ch in (0, 1):
    bed[:, ch] += (rumble * 0.12 + shouts * 0.05) * siege
    bed[:, ch] += noise(LEN, 150, 700) * 0.04 * np.interp(t, [10.6, 11, 12.6, 13.5], [0, 1, 1, 0])

for when, pan in [(0.2, -0.3), (1.1, -0.5), (3.7, -0.2), (4.1, 0.3), (6.1, 0.15), (6.55, -0.4), (9.3, 0.3)]:
    put(launch(), when, 0.34, pan)
for when, g, pan in [(3.02, 0.45, -0.2), (8.02, 0.95, 0.05), (9.95, 0.3, 0.35), (10.35, 0.4, -0.2)]:
    put(boom(), when, g, pan)
for _ in range(95):
    put(arrow(), rng.uniform(0.5, 10.6), rng.uniform(0.03, 0.12), rng.uniform(-0.9, 0.9))
for i in range(6):  # ram: wheels and heavy steps
    put(boom(0.3), 3.7 + i * 0.42, 0.12, 0)
put(horn(), 10.95, 0.42, -0.05)

# hooves: a growing thunder during the charge
level = lambda q: np.interp(q, [12.3, 12.8, 14.1, 15.6, 16.2, 17.4, 18.6, 19.6], [0, 0.9, 0.75, 1, 0.55, 0.4, 0.3, 0])
q = 12.3
while q < 19.6:
    for _ in range(3):
        put(hoof(), q + rng.uniform(0, 0.05), 0.34 * level(q), rng.uniform(-0.8, 0.8))
    q += rng.uniform(0.018, 0.045)
put(boom(), 15.78, 0.7, 0)
for _ in range(46):
    w = 15.75 + rng.exponential(0.5)
    if w < 17.6:
        put(tumble(), w, rng.uniform(0.12, 0.35), rng.uniform(-0.7, 0.7))
        put(coin(), w + rng.uniform(0.05, 0.3), rng.uniform(0.02, 0.06), rng.uniform(-0.7, 0.7))
put(boom(1.2), 18.3, 0.55, 0)  # the ring closes, the title appears

raw = subprocess.run([sys.argv[1], "-v", "error", "-ss", "0.017", "-t", str(LEN), "-i", sys.argv[2], "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"], capture_output=True, check=True).stdout
music = np.zeros((N, 2))
m = np.frombuffer(raw, dtype=np.float32).reshape(-1, 2)[:N]
music[: len(m)] = m
music /= np.abs(music).max()
gain = np.interp(t, [0, 3.6, 10.6, 11.0, 12.4, 12.7, 17.4, 20], [0.5, 0.62, 0.62, 0.26, 0.3, 0.72, 0.8, 0.8])
mix = music * gain[:, None] + bed * 0.95
fade = np.minimum(1, t / 0.05) * np.clip((LEN - t) / 1.3, 0, 1) ** 1.2
mix = np.tanh(mix * fade[:, None] * 0.9)
pcm = (np.clip(mix / max(1, np.abs(mix).max()), -1, 1) * 32767).astype("<i2").tobytes()
source = ["-f", "s16le", "-ac", "2", "-ar", str(SR), "-i", "-"]


def loudness(chain):
    log = subprocess.run([sys.argv[1], "-hide_banner", *source, "-af", chain + "loudnorm=print_format=json", "-f", "null", "-"], input=pcm, capture_output=True, check=True).stderr.decode()
    return float(json.loads(log[log.rindex("{"):log.rindex("}") + 1])["input_i"])


# one constant gain to -14 LUFS keeps the dynamics; the limiter only catches peaks
gain_db = 0.0
chain = ""
for _ in range(3):
    gain_db += -14 - loudness(chain)
    chain = f"volume={gain_db:.2f}dB,alimiter=limit=0.82:level=disabled,"
subprocess.run([sys.argv[1], "-y", "-v", "error", *source, "-af", chain.rstrip(","), "-ar", str(SR), sys.argv[3]], input=pcm, check=True)
print("sound ->", sys.argv[3])
