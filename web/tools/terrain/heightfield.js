/**
 * Height profile of the world: one continuous function of the world position.
 * Pure module (browser and node).
 *
 * Everything standing at (x, z) is lifted by the same amount, so neighboring
 * tiles, the overlays on them and buildings stay joined.
 *
 * Every `spacing` hexes (along q and r) a plateau tile lies completely level at
 * its own height; the slopes run between the plateaus, so no crest is narrower
 * than a tile. Water hexes are level (height 0) and the land rises away from
 * them, so no river runs uphill.
 */

import { hexCorners, hexDisk, hexDistance, hexToPixel, pixelToHex } from '../../js/lib/hex.js';
import { valueNoise } from './generator.js';

export const HEIGHT_DEFAULTS = {
  amplitude: 0.8, // highest possible hill, in hex radii
  wavelength: 10, // distance between hills, in hexes
  spacing: 4, // hexes from one plateau tile to the next, at least 3
  shore: 3, // hexes over which the land rises from the water
};

const WATER_TYPES = new Set(['lake', 'river', 'bridge']);
const HEX_STEP = Math.sqrt(3); // distance between neighbor centers
/** Level area around a water hex center: its corners (1) plus a margin for the texture filter. */
const WATER_REACH = 1.35;

const smooth = (t) => t * t * (3 - 2 * t);

/** Nearest point with all entries >= 0 and sum 1 (Euclidean projection onto the simplex). */
function toSimplex(values) {
  const sorted = [...values].sort((a, b) => b - a);
  let sum = 0;
  let shift = 0;
  for (let n = 0; n < sorted.length; n++) {
    sum += sorted[n];
    const candidate = (sum - 1) / (n + 1);
    if (sorted[n] > candidate) shift = candidate;
  }
  return values.map((v) => Math.max(0, v - shift));
}

/** @returns {(x:number, z:number) => number} height at a world position */
export function createHeightField(world, options = {}) {
  const { amplitude, wavelength, shore, spacing } = { ...HEIGHT_DEFAULTS, ...options };
  const noise = valueNoise(world.params.seed + 303);
  const scale = wavelength * HEX_STEP;
  const step = Math.max(3, Math.round(spacing));
  const ramp = Math.max(1, shore) * HEX_STEP;
  const search = Math.ceil(Math.max(1, shore)) + 2;
  const water = new Map(); // hex key -> water centers within reach of that hex
  const plateaus = new Map(); // lattice key -> height
  // Stretches the lattice weights so that one of them is exactly 1 on a whole plateau tile
  const stretch = 1 / (1 - 2.2 / (1.5 * step));

  const nearbyWater = ({ q, r }) => {
    const id = `${q},${r}`;
    if (!water.has(id)) {
      water.set(id, hexDisk(q, r, search)
        .filter((h) => WATER_TYPES.has(world.tiles.get(`${h.q},${h.r}`)?.type))
        .map((h) => hexToPixel(h.q, h.r, 1)));
    }
    return water.get(id);
  };

  /** Highest the land may be at this distance from the nearest water. */
  const limit = (x, z, margin) => {
    let distance = Infinity;
    for (const p of nearbyWater(pixelToHex(x, z, 1))) distance = Math.min(distance, Math.hypot(p.x - x, p.y - z));
    return amplitude * smooth(Math.min(1, Math.max(0, (distance - margin - WATER_REACH) / ramp)));
  };

  const plateau = (i, j) => {
    const id = `${i},${j}`;
    if (!plateaus.has(id)) {
      const p = hexToPixel(i * step, j * step, 1);
      const hills = noise(p.x / scale, p.y / scale) * 0.75 + noise((p.x * 2.1) / scale, (p.y * 2.1) / scale) * 0.25;
      // Low enough that the water limit nowhere cuts into the tile (its corners are 1 from the center)
      plateaus.set(id, Math.min(amplitude * hills, limit(p.x, p.y, 1)));
    }
    return plateaus.get(id);
  };

  return (x, z) => {
    // The plateau tiles form a triangle lattice; find the triangle around (x, z)
    const u = ((2 / 3) * x) / step;
    const v = (-x / 3 + (HEX_STEP / 3) * z) / step;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    const corners = fu + fv < 1
      ? [[i, j, 1 - fu - fv], [i + 1, j, fu], [i, j + 1, fv]]
      : [[i + 1, j + 1, fu + fv - 1], [i, j + 1, 1 - fu], [i + 1, j, 1 - fv]];
    const weights = toSimplex(corners.map(([, , w]) => stretch * (w - 1 / 3) + 1 / 3)).map(smooth);
    let sum = 0;
    let total = 0;
    corners.forEach(([a, b], n) => {
      if (!weights[n]) return;
      sum += weights[n] * plateau(a, b);
      total += weights[n];
    });
    return Math.min(sum / total, limit(x, z, 0));
  };
}

/**
 * The `count` hexes with the largest height difference across their tile, no two
 * of them neighbors (for test buildings on the slopes).
 */
export function steepestHexes(heightAt, hexes, count) {
  const rise = ({ q, r }) => {
    const p = hexToPixel(q, r, 1);
    const heights = hexCorners(p.x, p.y, 1).map((c) => heightAt(c.x, c.y));
    return Math.max(...heights) - Math.min(...heights);
  };
  const out = [];
  for (const { hex } of hexes.map((h) => ({ hex: h, rise: rise(h) })).sort((a, b) => b.rise - a.rise)) {
    if (out.length === count) break;
    if (out.every((other) => hexDistance(hex, other) > 1)) out.push(hex);
  }
  return out;
}
