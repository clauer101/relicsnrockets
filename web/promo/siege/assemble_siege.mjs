#!/usr/bin/env node
/**
 * Frames + sound -> video.   node promo/siege/assemble_siege.mjs preview|final
 * Writes <PROMO_ROOT>/out/kronenfels_16x9_preview.mp4 or kronenfels_16x9_1080p60.mp4.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FFMPEG } from '../lib/tools.mjs';

const PROMO_ROOT = process.env.PROMO_ROOT || 'D:/RelicsnRockets/promo';
const MUSIC = process.env.SIEGE_MUSIC || 'D:/RelicsnRockets/rnr_artwork/input/tunetank-medieval-waltz-music-412748.mp3';
const final = process.argv[2] === 'final';
const dir = `${PROMO_ROOT}/frames/kronenfels/${final ? 'final' : 'preview'}`;
const out = `${PROMO_ROOT}/out/kronenfels_16x9_${final ? '1080p60' : 'preview'}.mp4`;
const wav = `${PROMO_ROOT}/out/kronenfels_audio.wav`;
mkdirSync(`${PROMO_ROOT}/out`, { recursive: true });
const run = (cmd, args) => { const r = spawnSync(cmd, args, { stdio: 'inherit' }); if (r.status) process.exit(r.status ?? 1); };
run(process.env.PYTHON || `${PROMO_ROOT}/.venv/Scripts/python.exe`, [fileURLToPath(new URL('./sound.py', import.meta.url)), FFMPEG, MUSIC, wav]);
// one reader thread: ffmpeg 9.1 often crashes when it reads PNG with many threads and encodes with preset slow
run(FFMPEG, ['-y', '-v', 'error', '-threads', '1', '-framerate', final ? '60' : '30', '-i', `${dir}/f%05d.${final ? 'png' : 'jpg'}`, '-i', wav,
  '-c:v', 'libx264', '-preset', final ? 'slow' : 'veryfast', '-crf', final ? '15' : '21', '-pix_fmt', 'yuv420p',
  '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-vf', 'scale=out_color_matrix=bt709:out_range=tv',
  '-c:a', 'aac', '-b:a', '256k', '-t', '20', '-movflags', '+faststart', out]);
console.log('video ->', out);
