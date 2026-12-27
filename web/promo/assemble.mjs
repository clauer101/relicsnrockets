#!/usr/bin/env node
/**
 * Assemble: recorded frames + titles + music + voice-over → video file(s), driven by an edit list.
 *
 *   node promo/assemble.mjs 16x9 [--quality preview|final] [--res 1080|2160] [--out file.mp4] [--no-audio]
 *   node promo/assemble.mjs 9x16 ...
 *
 * Reads promo/edit/edit_<format>.json (clips, titles, vo, music). Frames come from
 * <PROMO_ROOT>/frames/<take>/<wide|tall>/<quality>/<shot>/fNNNNN.(jpg|png) — record them with promo/capture.mjs.
 * Nothing here talks to the game; re-running only re-encodes.
 */

import { readFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { FFMPEG } from './lib/tools.mjs';
import { PROMO_ROOT, FRAMES } from './lib/session.mjs';
import { timeline, at, mixAudio } from './audio_mix.mjs';

const a = process.argv.slice(2);
const fmtArg = a[0];
const arg = (n, d) => (a.includes(n) ? a[a.indexOf(n) + 1] : d);
if (!['16x9', '9x16', 'hero'].includes(fmtArg)) {
  console.error('usage: assemble.mjs 16x9|9x16|hero [--quality preview|final] [--res 1080|2160] [--out file.mp4] [--no-audio]');
  process.exit(1);
}
const quality = arg('--quality', 'preview');
const edit = JSON.parse(readFileSync(new URL(`./edit/edit_${fmtArg}.json`, import.meta.url), 'utf8'));
const tall = edit.format === 'tall';
const res = Number(arg('--res', quality === 'final' ? 1080 : 540));
// `--res` is the short side: 1080 → 1920×1080 (16:9) or 1080×1920 (9:16); 2160 → 3840×2160 / 2160×3840
const long = Math.round((res * 16) / 9 / 2) * 2;
const OUTW = tall ? res : long;
const OUTH = tall ? long : res;
const fps = quality === 'final' ? (edit.fps ?? 60) : 30;
const out = arg('--out', `${PROMO_ROOT}/out/${edit.name}_${quality}${res === (quality === 'final' ? 1080 : 540) ? '' : `_${res}`}.mp4`);
mkdirSync(`${PROMO_ROOT}/out`, { recursive: true });

const tl = timeline(edit);
const fmtDir = edit.format;
const inputs = [];
const filters = [];
const labels = [];

for (const [i, c] of edit.clips.entries()) {
  const speed = c.speed ?? 1;
  const dur = c.black ?? (c.to - c.from) / speed; // length on the timeline; the recorded span is dur * speed
  if (c.black) {
    inputs.push('-f', 'lavfi', '-i', `color=c=black:s=${OUTW}x${OUTH}:r=${fps}:d=${dur}`);
  } else {
    const dir = `${FRAMES}/${fmtDir}/${quality}/${c.shot}`;
    if (!existsSync(dir)) throw new Error(`no frames for ${c.id} ${c.shot} (${dir}) — run capture.mjs`);
    const files = readdirSync(dir).filter((f) => /^f\d+\.(png|jpg)$/.test(f)).sort();
    const ext = files[0].split('.').pop();
    const meta = JSON.parse(readFileSync(`${dir}/shot.json`, 'utf8'));
    const first = Math.round(c.from * meta.fps) + 1;
    const need = first + Math.round((c.to - c.from) * meta.fps) - 1;
    if (need > files.length) throw new Error(`${c.id}: only ${files.length} frames, need up to ${need}`);
    // one decoder thread per clip: with 20 clips of 4K frames open at once the memory runs out otherwise
    inputs.push('-threads', '1', '-framerate', `${meta.fps}`, '-start_number', `${first}`, '-i', `${dir}/f%05d.${ext}`);
    // clip.speed (optional): playback speed of the clip, e.g. 0.5 = slow motion (uses the recorded frames)
  }
  const inLabel = `${i}:v`;
  filters.push(`[${inLabel}]trim=duration=${dur * speed},setpts=(PTS-STARTPTS)/${speed},scale=${OUTW}:${OUTH}:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,fps=${fps},format=yuv420p[c${i}]`);
  labels.push(`[c${i}]`);
}

let n = edit.clips.length;
filters.push(`${labels.join('')}concat=n=${labels.length}:v=1:a=0[cat]`);
// look: gentle contrast/saturation, slightly darker corners; fades from/to black
filters.push(`[cat]eq=contrast=1.04:saturation=1.07,vignette=angle=PI/11,fade=t=in:st=0:d=${edit.fadeIn ?? 0.5},fade=t=out:st=${tl.total - (edit.fadeOut ?? 1.2)}:d=${edit.fadeOut ?? 1.2}[base]`);

let last = 'base';
for (const [k, t] of (edit.titles || []).entries()) {
  const png = `${PROMO_ROOT}/titles/${fmtDir}/${t.id}.png`;
  if (!existsSync(png)) throw new Error(`missing title ${png} — run promo/titles/titles.mjs`);
  const t0 = at(tl, t);
  inputs.push('-loop', '1', '-framerate', `${fps}`, '-t', `${t.dur}`, '-i', png);
  filters.push(`[${n}:v]format=rgba,scale=${OUTW}:${OUTH},fade=t=in:st=0:d=0.4:alpha=1,fade=t=out:st=${t.dur - 0.45}:d=0.45:alpha=1,setpts=PTS-STARTPTS+${t0}/TB[ti${k}]`);
  filters.push(`[${last}][ti${k}]overlay=format=auto:eof_action=pass:enable='between(t,${t0},${t0 + t.dur})'[o${k}]`);
  last = `o${k}`;
  n++;
}

const args = ['-y', '-v', 'error', '-stats', ...inputs];
let audioPath = null;
if (!a.includes('--no-audio')) {
  audioPath = `${PROMO_ROOT}/out/${edit.name}_audio.wav`;
  mixAudio(edit, audioPath, { quiet: true });
  args.push('-i', audioPath);
}
args.push('-filter_complex', filters.join(';'), '-map', `[${last}]`);
if (audioPath) args.push('-map', `${n}:a`, '-c:a', 'aac', '-b:a', '256k');
const crf = quality === 'final' ? 14 : 22;
args.push('-c:v', 'libx264', '-preset', quality === 'final' ? 'slow' : 'veryfast', '-crf', `${crf}`, '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-r', `${fps}`, '-movflags', '+faststart', '-t', `${tl.total}`, out);
console.log(`assembling ${fmtArg} (${quality}, ${OUTW}x${OUTH} @ ${fps} fps, ${tl.total.toFixed(1)} s) → ${out}`);
const r = spawnSync(FFMPEG, args, { stdio: 'inherit' });
if (r.status !== 0) console.error(`\nffmpeg failed (${r.error?.message ?? r.signal ?? `exit code ${r.status}`}): ${out} is not usable`);
process.exit(r.status ?? 1);
