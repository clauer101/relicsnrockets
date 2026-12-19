#!/usr/bin/env node
/**
 * Audio mix of an edit list: music segments (with crossfades, gain curves = crescendo) + voice-over with
 * ducking, loudness-normalized. Used by assemble.mjs; can also run alone:
 *   node promo/audio_mix.mjs promo/edit/edit_16x9.json [out.wav]
 */

import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { FFMPEG } from './lib/tools.mjs';
import { PROMO_ROOT } from './lib/session.mjs';

const MUSIC = {
  stone: 'jakob_welik-whispers-of-the-stone-age-hall-track-43-509318.mp3',
  medieval: 'tunetank-medieval-waltz-music-412748.mp3',
  renaissance: '57592395-renaissance-style-acoustic-guitar-603684.mp3',
  industrial: 'bransboynd-melodic-techno-405050-industrialmodern.mp3',
  future: 'alexzavesa-techno-dynamic-60s-644838-future.mp3',
};
const INPUT = 'D:/RelicsnRockets/rnr_artwork/input';

/** Start time of every clip (cumulative) and the total length. */
export function timeline(edit) {
  const start = {};
  let t = 0;
  for (const c of edit.clips) {
    start[c.id] = t;
    t += c.black ?? (c.to - c.from) / (c.speed ?? 1);
  }
  return { start, total: t };
}
export const at = (tl, ref) => tl.start[ref.clip] + (ref.offset ?? 0);

/** dB keyframes [[t, dB], …] as an ffmpeg volume expression of the segment time t. */
function gainExpr(keys) {
  const k = keys && keys.length ? keys : [[0, 0]];
  let expr = `${k[k.length - 1][1]}`;
  for (let i = k.length - 2; i >= 0; i--) {
    const [t0, a] = k[i];
    const [t1, b] = k[i + 1];
    expr = `if(lt(t,${t1}),${a}+(${b - a})*(t-${t0})/${t1 - t0},${expr})`;
  }
  return `pow(10,(${expr})/20)`;
}

export function mixAudio(edit, out, { quiet = false } = {}) {
  const tl = timeline(edit);
  const args = ['-y', '-v', 'error'];
  const chains = [];
  const musicLabels = [];
  const voLabels = [];
  let n = 0;

  for (const m of edit.music) {
    args.push('-i', `${INPUT}/${MUSIC[m.track]}`);
    const label = `m${n}`;
    const d = m.dur;
    const t0 = at(tl, m);
    chains.push(
      `[${n}:a]atrim=start=${m.trackStart}:duration=${d},asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,`
      + `afade=t=in:st=0:d=${m.fadeIn ?? 0.02}:curve=qsin,afade=t=out:st=${Math.max(0, d - (m.fadeOut ?? 0.02))}:d=${m.fadeOut ?? 0.02}:curve=qsin,`
      + `volume='${gainExpr(m.gain)}':eval=frame,adelay=${Math.round(Math.max(0, t0) * 1000)}|${Math.round(Math.max(0, t0) * 1000)}[${label}]`,
    );
    musicLabels.push(`[${label}]`);
    n++;
  }
  for (const v of edit.vo) {
    args.push('-i', `${PROMO_ROOT}/audio/vo/${v.file}.wav`);
    const label = `v${n}`;
    const t0 = at(tl, v);
    chains.push(
      `[${n}:a]aformat=sample_rates=48000:channel_layouts=mono,highpass=f=70,acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120,`
      + `volume=${(v.gainDb ?? 0) + 2}dB,pan=stereo|c0=c0|c1=c0,adelay=${Math.round(t0 * 1000)}|${Math.round(t0 * 1000)}[${label}]`,
    );
    voLabels.push(`[${label}]`);
    n++;
  }
  chains.push(`${musicLabels.join('')}amix=inputs=${musicLabels.length}:normalize=0:duration=longest[music]`);
  chains.push(`${voLabels.join('')}amix=inputs=${voLabels.length}:normalize=0:duration=longest,asplit=2[vo][vosc]`);
  // music ducks under the voice
  chains.push('[music][vosc]sidechaincompress=threshold=0.03:ratio=5:attack=20:release=350:makeup=1[ducked]');
  chains.push(`[ducked][vo]amix=inputs=2:normalize=0:duration=longest,apad=whole_dur=${tl.total},atrim=0:${tl.total},`
    + 'loudnorm=I=-15:TP=-1.5:LRA=9,alimiter=limit=0.89:level=disabled[a]');
  args.push('-filter_complex', chains.join(';'), '-map', '[a]', '-ar', '48000', '-ac', '2', out);
  const r = spawnSync(FFMPEG, args, { stdio: quiet ? 'pipe' : 'inherit' });
  if (r.status) throw new Error(`audio mix failed\n${r.stderr?.toString() ?? ''}`);
  return { total: tl.total };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  const edit = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const out = process.argv[3] || `${PROMO_ROOT}/out/${edit.name}_audio.wav`;
  mixAudio(edit, out);
  console.log('audio →', out);
}
