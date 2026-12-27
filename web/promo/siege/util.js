/** Small math helpers. Everything here is deterministic: a frame looks the same whenever it is rendered. */

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
/** Smooth step from 0 at `a` to 1 at `b` (a > b runs the other way round). */
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Signed difference of two angles in (-PI, PI]. */
export const angleDiff = (a, b) => { const d = (a - b) % TAU; return d > Math.PI ? d - TAU : d <= -Math.PI ? d + TAU : d; };

/** Random generator with a seed (mulberry32). */
export function rng(seed) {
  let s = (seed * 2654435761) | 0;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (a, b) => a + (b - a) * next();
  next.pick = (list) => list[Math.floor(next() * list.length)];
  return next;
}

function hash(ix, iy) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Value noise in [0, 1]. `period` makes it tile. */
export function noise2(x, y, period = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const w = period ? (n) => ((n % period) + period) % period : (n) => n;
  const a = hash(w(ix), w(iy));
  const b = hash(w(ix + 1), w(iy));
  const c = hash(w(ix), w(iy + 1));
  const d = hash(w(ix + 1), w(iy + 1));
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

/** Fractal noise, about [-1, 1]. */
export function fbm(x, y, octaves = 4) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * (noise2(x + i * 19.7, y - i * 7.3) * 2 - 1);
    norm += amp;
    amp *= 0.5;
    x *= 2.03;
    y *= 2.03;
  }
  return sum / norm;
}
