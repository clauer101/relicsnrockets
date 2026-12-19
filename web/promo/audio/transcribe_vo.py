"""Transcribe the voice-over file with word timestamps and map it onto the script lines.

Usage: python transcribe_vo.py <voice.wav> <out.json>
Needs faster-whisper (own venv, see promo/README.md).
"""
import json
import re
import sys

from faster_whisper import WhisperModel

SCRIPT = {
    "VO01": "Every empire begins with a single fire.",
    "VO02": "A few huts. A wooden wall. And a path, that leads straight to your door.",
    "VO03": "Build your empire.",
    "VO04": "Research an extensive tech tree, one discovery at a time.",
    "VO05": "Plan your defense. Every tower, every turn of the path counts.",
    "VO06": "Evolve through the eras, from slings, to lasers.",
    "VO07": "Turn a village into a fortress.",
    "VO08": "But you are not alone.",
    "VO09": "They are coming.",
    "VO10": "And in the end,",
    "VO11": "prevail.",
    "VO12": "Maybe.",
    "VO13": "Relics and Rockets. Play now.",
}

src, out = sys.argv[1], sys.argv[2]
model = WhisperModel("small.en", device="cpu", compute_type="int8")
segments, info = model.transcribe(src, word_timestamps=True, language="en", beam_size=5, vad_filter=False)
words = []
for seg in segments:
    for w in seg.words:
        words.append({"w": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3)})
print(f"{len(words)} words, duration {info.duration:.2f}s")
print(" ".join(f"{w['w']}@{w['start']:.2f}" for w in words))

norm = lambda s: re.sub(r"[^a-z']", "", s.lower())  # noqa: E731
script_words = []
for key, text in SCRIPT.items():
    for tok in text.split():
        if norm(tok):
            script_words.append((key, norm(tok)))

# greedy alignment: walk the transcript and the script together
lines = {k: {"start": None, "end": None, "words": []} for k in SCRIPT}
si = 0
for w in words:
    n = norm(w["w"])
    if not n:
        continue
    # find the next script word that matches within a small window
    for j in range(si, min(si + 4, len(script_words))):
        if script_words[j][1] == n:
            key = script_words[j][0]
            L = lines[key]
            L["start"] = w["start"] if L["start"] is None else L["start"]
            L["end"] = w["end"]
            L["words"].append(w["w"])
            si = j + 1
            break
for k, v in lines.items():
    print(k, v["start"], v["end"], " ".join(v["words"]))
json.dump({"words": words, "lines": lines, "duration": info.duration}, open(out, "w"), indent=1)
