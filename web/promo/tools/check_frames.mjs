#!/usr/bin/env node
/**
 * Checks every recorded frame of the shots an edit uses, not just a contact sheet: missing frames, jumps that are
 * no cut (something flashes through the picture) and frames without detail (the camera is inside a model).
 *
 *   node promo/tools/check_frames.mjs [16x9|9x16] [--quality final|preview] [<shot> ...]
 *
 * Intended cuts inside a shot come from its module (`cuts`, seconds). Exit code 1 when something was found.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { FFMPEG } from '../lib/tools.mjs';
import { FRAMES } from '../lib/session.mjs';

const args = process.argv.slice(2);
const q = args.indexOf('--quality');
const quality = q >= 0 ? args.splice(q, 2)[1] : 'final';
const format = ['16x9', '9x16'].includes(args[0]) ? args.shift() : '16x9';
const edit = JSON.parse(readFileSync(new URL(`../edit/edit_${format}.json`, import.meta.url), 'utf8'));
const shots = args.length ? args : [...new Set(edit.clips.filter((c) => c.shot).map((c) => c.shot))];
const [W, H] = [64, 36];
/** Mean brightness change (0..255) between two frames that counts as a jump, and how far above the motion around it. */
const JUMP = 9;
const OVER = 2.2;
/** Least spread of brightness (standard deviation) in a frame that shows something. */
const DETAIL = 7.5;

/** All frames of a folder as small gray pictures. */
const read = (dir, ext) => new Promise((ok, fail) => {
  const p = spawn(FFMPEG, ['-v', 'error', '-i', `${dir}/f%05d.${ext}`, '-vf', `scale=${W}:${H}:flags=area,format=gray`, '-f', 'rawvideo', '-']);
  const parts = [];
  p.stdout.on('data', (d) => parts.push(d));
  p.stderr.on('data', (d) => process.stderr.write(d));
  p.on('close', (code) => (code ? fail(new Error(`ffmpeg failed on ${dir}`)) : ok(Buffer.concat(parts))));
});

async function check(shot) {
  const dir = `${FRAMES}/${edit.format}/${quality}/${shot}`;
  if (!existsSync(`${dir}/shot.json`)) return [`${shot}: not recorded`];
  const { fps } = JSON.parse(readFileSync(`${dir}/shot.json`, 'utf8'));
  const files = readdirSync(dir).filter((f) => /^f\d+\.(png|jpg)$/.test(f)).sort();
  const need = Math.max(...edit.clips.filter((c) => c.shot === shot).map((c) => Math.round(c.to * fps)), 0);
  const found = [];
  if (files.length < need) found.push(`${shot}: ${files.length} frames, the edit needs ${need}`);
  const data = await read(dir, files[0].split('.').pop());
  const n = data.length / (W * H);
  if (n !== files.length) found.push(`${shot}: only ${n} of ${files.length} frames can be read`);
  const src = readFileSync(new URL(`../shots/${shot}.js`, import.meta.url), 'utf8');
  const cuts = (/^ {2}cuts: \[([^\]]*)\]/m.exec(src)?.[1] ?? '').split(',').filter(Boolean).map((c) => Math.round(Number(c) * fps));
  const at = (i) => data.subarray(i * W * H, (i + 1) * W * H);
  const diff = [0];
  for (let i = 1; i < n; i++) {
    const [a, b] = [at(i - 1), at(i)];
    let d = 0;
    for (let k = 0; k < a.length; k++) d += Math.abs(a[k] - b[k]);
    diff.push(d / a.length);
  }
  const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
  const usual = middle(diff);
  const bad = new Map();
  for (let i = 0; i < n; i++) {
    if (diff[i] > JUMP && diff[i] > middle(diff.slice(Math.max(1, i - 12), i + 13)) * OVER && !cuts.some((c) => Math.abs(c - i) <= 1)) bad.set(i, `jump ${diff[i].toFixed(0)}`);
    const f = at(i);
    const mean = f.reduce((s, v) => s + v, 0) / f.length;
    const spread = Math.sqrt(f.reduce((s, v) => s + (v - mean) ** 2, 0) / f.length);
    if (spread < DETAIL) bad.set(i, `${bad.has(i) ? `${bad.get(i)}, ` : ''}no detail ${spread.toFixed(0)}`);
  }
  // one line per stretch of neighboring frames
  let last = -9;
  for (const [i, why] of [...bad].sort((a, b) => a[0] - b[0])) {
    if (i - last > 3) found.push(`${shot}: frame ${i + 1} (${(i / fps).toFixed(2)} s) ${why}`);
    else found[found.length - 1] += ` | ${i + 1} ${why}`;
    last = i;
  }
  if (!found.length) console.log(`${shot}: ${n} frames ok (usual change ${usual.toFixed(1)}, most ${Math.max(...diff.filter((_, i) => !cuts.some((c) => Math.abs(c - i) <= 1))).toFixed(1)})`);
  return found;
}

const results = [];
const queue = [...shots];
await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) results.push(...await check(queue.shift())); }));
for (const r of results) console.log(r);
console.log(results.length ? `${results.length} findings` : `all ${shots.length} shots ok`);
process.exit(results.length ? 1 : 0);
