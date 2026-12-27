#!/usr/bin/env node
/**
 * Contact sheet of a recorded shot: N evenly spaced frames in a grid (ffmpeg).
 *   node promo/tools/contact_sheet.mjs <shot> [--n 6] [--cols 3] [--format wide] [--quality preview] [--width 640]
 * Writes <PROMO_ROOT>/frames/<take>/sheets/<shot>.jpg
 */

import { readdirSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { FRAMES } from '../lib/session.mjs';
import { FFMPEG } from '../lib/tools.mjs';

const a = process.argv.slice(2);
const shot = a[0];
const arg = (n, d) => (a.includes(n) ? a[a.indexOf(n) + 1] : d);
const n = Number(arg('--n', 6));
const cols = Number(arg('--cols', 3));
const format = arg('--format', 'wide');
const quality = arg('--quality', 'preview');
const width = Number(arg('--width', 640));

const dir = `${FRAMES}/${format}/${quality}/${shot}`;
const files = readdirSync(dir).filter((f) => /^f\d+\.(png|jpg)$/.test(f)).sort();
const ext = files[0].split('.').pop();
const pick = Array.from({ length: n }, (_, i) => files[Math.round((i * (files.length - 1)) / Math.max(1, n - 1))]);
mkdirSync(`${FRAMES}/sheets`, { recursive: true });
const out = `${FRAMES}/sheets/${shot}${format === 'tall' ? '_tall' : ''}.jpg`;
const inputs = pick.flatMap((f) => ['-i', `${dir}/${f}`]);
const rows = Math.ceil(n / cols);
const layout = pick.map((_, i) => `${(i % cols) * width}_${Math.floor(i / cols) * Math.round((width * 9) / 16)}`).join('|');
const scale = pick.map((_, i) => `[${i}:v]scale=${width}:-2[s${i}]`).join(';');
const stack = pick.map((_, i) => `[s${i}]`).join('');
const r = spawnSync(FFMPEG, ['-y', '-v', 'error', ...inputs, '-filter_complex', `${scale};${stack}xstack=inputs=${n}:layout=${layout}[v]`, '-map', '[v]', '-frames:v', '1', '-q:v', '3', out], { stdio: 'inherit' });
if (r.status) process.exit(r.status);
console.log(`${out} (${n} frames of ${files.length}, ${ext}, grid ${cols}x${rows})`);
