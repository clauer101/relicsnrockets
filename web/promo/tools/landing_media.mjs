#!/usr/bin/env node
/**
 * Builds the videos of the landing page and their posters (web/assets/media/landing/) from the finished 16:9 film.
 *
 *   node promo/tools/landing_media.mjs [--out <dir>] [--only hero|trailer|posters|stills]   (the parts can run side by side)
 *
 * Needs the 4K master (assemble.mjs 16x9 --quality final --res 2160) and the final frames of the shots in
 * edit/edit_hero.json. Sizes and bit rates are chosen for the web: the trailer stays near 40 MB.
 */

import { mkdirSync, rmSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FFMPEG } from '../lib/tools.mjs';
import { PROMO_ROOT, FRAMES } from '../lib/session.mjs';

const i = process.argv.indexOf('--out');
const out = i > 0 ? process.argv[i + 1] : fileURLToPath(new URL('../../assets/media/landing', import.meta.url));
const k = process.argv.indexOf('--only');
const parts = k > 0 ? [process.argv[k + 1]] : ['hero', 'trailer', 'posters', 'stills'];
if (!parts.every((p) => ['hero', 'trailer', 'posters', 'stills'].includes(p))) throw new Error('--only hero|trailer|posters|stills');
const work = `${PROMO_ROOT}/out/landing_work_${parts.join('_')}`;
mkdirSync(work, { recursive: true });
mkdirSync(out, { recursive: true });

/** Gallery and feature pictures of the landing page: name → [shot, frame]. still_techtree is a picture of the UI and stays. */
const STILLS = {
  still_small_base: ['s02_crane_small', 80],
  still_growing_empire: ['s04_growth_timelapse', 150],
  still_defense_plan: ['s07_plan_defense', 200],
  still_siege_tank: ['s17_speed_ramp', 30],
  still_city_walls: ['s04_growth_timelapse', 295],
  still_topdown: ['s12_topdown', 200],
  still_battle: ['s15_battle_crane', 60],
  still_fortress: ['s11_drone_flight', 410],
};

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: work });
  if (r.status !== 0) throw new Error(`${args.slice(0, 6).join(' ')} … failed (${r.signal ?? r.status})`);
};
const BT709 = ['-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];

/** H.264 for browsers in two passes, so the file size is known beforehand. */
function web(src, name, { width, height, kbit, audio }) {
  const video = ['-vf', `fps=30,scale=${width}:${height}:flags=lanczos`, '-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-b:v', `${kbit}k`,
    '-maxrate', `${kbit * 2}k`, '-bufsize', `${kbit * 4}k`, '-g', '60', ...BT709, '-passlogfile', name];
  run(FFMPEG, ['-y', '-v', 'error', '-i', src, ...video, '-pass', '1', '-an', '-f', 'null', '-']);
  run(FFMPEG, ['-y', '-v', 'error', '-i', src, ...video, '-pass', '2', ...(audio ? ['-c:a', 'aac', '-b:a', '160k'] : ['-an']), '-movflags', '+faststart', `${out}/${name}.mp4`]);
}
/** The look of the film (see assemble.mjs) for a single recorded frame. */
const LOOK = 'format=yuv444p,eq=contrast=1.04:saturation=1.07,vignette=angle=PI/11';
const still = (src, name, width, height, quality) => run(FFMPEG, ['-y', '-v', 'error', '-i', src, '-vf',
  `scale=${width}:${height}:flags=lanczos,${LOOK}`, '-c:v', 'libwebp', '-quality', `${quality}`, '-frames:v', '1', `${out}/${name}.webp`]);

const frame = (shot, n) => `${FRAMES}/wide/final/${shot}/f${String(n).padStart(5, '0')}.png`;

const files = [];
if (parts.includes('hero')) {
  run(process.execPath, [fileURLToPath(new URL('../assemble.mjs', import.meta.url)), 'hero', '--quality', 'final', '--res', '1080', '--no-audio', '--out', `${work}/hero_master.mp4`]);
  web(`${work}/hero_master.mp4`, 'hero', { width: 1920, height: 1080, kbit: 3500 });
  web(`${work}/hero_master.mp4`, 'hero-720', { width: 1280, height: 720, kbit: 2300 });
  files.push('hero.mp4', 'hero-720.mp4');
}
if (parts.includes('trailer')) {
  web(`${PROMO_ROOT}/out/RnR_promo_v2_16x9_final_2160.mp4`, 'trailer', { width: 1920, height: 1080, kbit: 3650, audio: true });
  files.push('trailer.mp4');
}
if (parts.includes('posters')) {
  still(frame('s21_land_flight', 60), 'hero-poster', 1920, 1080, 82);
  still(frame('s17_speed_ramp', 150), 'trailer-poster', 1600, 900, 84);
  files.push('hero-poster.webp', 'trailer-poster.webp');
}

if (parts.includes('stills')) {
  for (const [name, [shot, n]] of Object.entries(STILLS)) {
    still(frame(shot, n), name, 1280, 720, 82);
    files.push(`${name}.webp`);
  }
  // Link preview (Open Graph): 1200×630, cut from a 16:9 frame instead of squeezing it
  run(FFMPEG, ['-y', '-v', 'error', '-i', frame('s10_era_morph', 200), '-vf',
    `scale=1200:630:force_original_aspect_ratio=increase:flags=lanczos,crop=1200:630,${LOOK},format=yuvj420p`, '-q:v', '3', '-frames:v', '1', `${out}/og.jpg`]);
  files.push('og.jpg');
}

for (const f of files) console.log(f, `${(statSync(`${out}/${f}`).size / 1e6).toFixed(1)} MB`);
rmSync(work, { recursive: true });
