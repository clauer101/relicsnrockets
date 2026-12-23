/**
 * Small citizen figures for the group picture of the empire panel:
 * assets/3d_high/citizen/<role>_<era>_<f|m>.webp (1024px, not in git)
 *   -> assets/sprites/citizens/<role>_<era>_<f|m>.webp (tracked)
 *
 * All figures get the same crop (union of their opaque areas), so relative size
 * and the line of the feet stay as rendered.
 *
 * Usage: node scripts/gen-citizen-thumbs.mjs
 */

import { mkdir, readdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(WEB, 'assets/3d_high/citizen');
const OUT = join(WEB, 'assets/sprites/citizens');
const HEIGHT = 144; // 3x the largest size on screen
const MIN_ALPHA = 8;

/** Bounding box of the opaque pixels. */
async function opaqueBox(file) {
  const { data, info } = await sharp(file).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true });
  const box = { x0: info.width, y0: info.height, x1: 0, y1: 0 };
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[y * info.width + x] < MIN_ALPHA) continue;
      box.x0 = Math.min(box.x0, x);
      box.y0 = Math.min(box.y0, y);
      box.x1 = Math.max(box.x1, x + 1);
      box.y1 = Math.max(box.y1, y + 1);
    }
  }
  return box;
}

const names = (await readdir(SRC)).filter((n) => /\.(png|webp)$/.test(n)).sort().reverse() // a figure with both files counts once
  .filter((n, i, all) => i === 0 || n.replace(/\.(png|webp)$/, '') !== all[i - 1].replace(/\.(png|webp)$/, '')).sort();
const boxes = await Promise.all(names.map((n) => opaqueBox(join(SRC, n))));
const crop = {
  left: Math.min(...boxes.map((b) => b.x0)),
  top: Math.min(...boxes.map((b) => b.y0)),
};
crop.width = Math.max(...boxes.map((b) => b.x1)) - crop.left;
crop.height = Math.max(...boxes.map((b) => b.y1)) - crop.top;

await mkdir(OUT, { recursive: true });
let bytes = 0;
for (const name of names) {
  const out = join(OUT, name.replace(/\.(png|webp)$/, '.webp'));
  await sharp(join(SRC, name)).extract(crop).resize({ height: HEIGHT }).webp({ quality: 85 }).toFile(out);
  bytes += (await stat(out)).size;
}
console.log(`${names.length} figures, ${(bytes / 1024).toFixed(0)} KB, crop ${crop.width}x${crop.height}`);
