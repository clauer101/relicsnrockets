"""Cut the voice-over file into one WAV per script line (cut points = middle of the pauses).

Usage: python split_vo.py <voice.wav> <vo_words.json> <out_dir> <ffmpeg.exe>
Writes VO01.wav ... VO13.wav (48 kHz mono, 16 bit, 12 ms fades) and lines.json
with each line's text, length and where it sat in the source file.
"""
import json
import subprocess
import sys
from pathlib import Path

src, words_json, out_dir, ffmpeg = sys.argv[1:5]
data = json.load(open(words_json))
lines = data["lines"]
keys = sorted(lines)
Path(out_dir).mkdir(parents=True, exist_ok=True)

edges = []
for i, k in enumerate(keys):
    start = 0.0 if i == 0 else (lines[keys[i - 1]]["end"] + lines[k]["start"]) / 2
    end = data["duration"] if i == len(keys) - 1 else (lines[k]["end"] + lines[keys[i + 1]]["start"]) / 2
    edges.append((k, start, end))

report = {}
for k, a, b in edges:
    out = Path(out_dir) / f"{k}.wav"
    dur = b - a
    fade = 0.012
    subprocess.run(
        [ffmpeg, "-y", "-v", "error", "-ss", f"{a:.3f}", "-t", f"{dur:.3f}", "-i", src,
         "-af", f"afade=t=in:d={fade},afade=t=out:st={dur - fade:.3f}:d={fade}",
         "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", str(out)],
        check=True,
    )
    report[k] = {
        "text": " ".join(lines[k]["words"]),
        "file": str(out),
        "source_start": round(a, 3),
        "length": round(dur, 3),
        "speech_start": round(lines[k]["start"] - a, 3),  # speech begins this long after the file start
        "speech_end": round(lines[k]["end"] - a, 3),
    }
    print(f"{k} {dur:5.2f}s  speech {report[k]['speech_start']:.2f}-{report[k]['speech_end']:.2f}  {report[k]['text']}")
json.dump(report, open(Path(out_dir) / "lines.json", "w"), indent=1)
