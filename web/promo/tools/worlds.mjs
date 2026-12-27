/**
 * The two landscapes of the promo and the maze drawn into each (world units: x = east, z = south).
 *
 *   valley    one lake valley from the first camp fire to the future city (S01–S06, S10–S23)
 *   fortress  a medieval mountain fortress: the way climbs the flank in hairpins (S07–S09, S22)
 */

import { DIRS, hexDisk, hexKey, hexNeighbors } from '../../js/lib/hex.js';
import { Land, hexAt, keyOf, pos } from './land.mjs';
import { mazePath, territory } from './maze_layout.mjs';

/** Largest base footprint; the area is kept free from the first stage on. */
export const BASE_ZONE = [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]];
const gauss = (x, z, [cx, cz], sx, sz = sx, turn = 0) => {
  const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  const [dx, dz] = [x - cx, z - cz];
  return Math.exp(-(((dx * c + dz * s) / sx) ** 2) - ((dz * c - dx * s) / sz) ** 2);
};
const at = (cells, [dq, dr]) => ({ q: cells.q + dq, r: cells.r + dr });
const grow = (cells, n) => new Map(cells.flatMap((c) => hexDisk(c.q, c.r, n)).map((h) => [keyOf(h), h]));

/** Wanted floor from hills: a sum of soft bumps with noise at the edges. */
const floorsOf = (bumps) => (x, z, noise) => {
  const v = bumps.reduce((s, b) => s + b.h * gauss(x, z, b.at, ...b.size), 0);
  return v + (noise(x / 6 + 30, z / 6 + 30) - 0.5) * 0.9 * Math.min(1, v * 1.5);
};

export const WORLDS = {
  valley: {
    seed: 23,
    amplitude: 2.4,
    anchor: { q: 0, r: -3 },
    // from the gate to the base
    maze: [
      [4.5, 16.5], [4.5, 14.7], [1.2, 13.4], [-3.5, 12.4], [-8, 14.6], [-12.5, 13.2], [-14.8, 9.2], [-12.4, 6], [-8.4, 9.4], [-3.6, 8], [1.6, 9.8],
      [6.4, 11.3], [10.8, 10.4], [11.6, 6], [8.6, 3.2], [5.4, 6.8], [1.8, 5.8], [-3, 4.4], [-7.6, 5.2], [-11.4, 1.8], [-13.8, -2.6],
      [-12.6, -7.2], [-9, -9.4], [-6.6, -6.2], [-6.2, -2], [-2.6, -0.2], [2.4, 1], [6.2, -1], [6.9, -5.5], [4.5, -9.6], [0, -10.8], [-3.8, -8.4],
    ],
    margin: 2.3,
    quarters: [{ at: [9.6, 0.4], r: 2.8 }, { at: [-3, -12.4], r: 2.4 }, { at: [-16, 3], r: 3 }, { at: [12.6, 13], r: 2.4 }, { at: [-6, 17], r: 2.4 }],
    ponds: [{ at: [-10, -3.6], size: 4, stretch: [1, 1.2] }, { at: [8, 8.8], size: 3 }],
    lakes: [
      { at: [13.5, -7.5], size: 30, stretch: [0.85, 1.35], angle: 12, rough: 0.3 },
      { at: [-25, -13], size: 28, stretch: [1.3, 0.8], angle: -20, rough: 0.35 },
      { at: [25, 19], size: 26, stretch: [1.2, 0.8], angle: 30, rough: 0.35 },
      { at: [-29, 9], size: 14 }, { at: [4, -21.5], size: 26, stretch: [1.35, 0.85], rough: 0.35 }, { at: [2, -37], size: 14, stretch: [1.4, 0.7] }, { at: [36, -14], size: 22, stretch: [0.8, 1.3] },
      { at: [6, 41], size: 24, stretch: [1.5, 0.8] }, { at: [-36, 34], size: 22 }, { at: [-46, -22], size: 20 }, { at: [44, 38], size: 26 },
    ],
    rivers: [
      { points: [[13, -2], [14.4, 3], [16, 8], [15.6, 14], [10.6, 19.4], [4, 21.8], [-3, 21], [-10, 22.4], [-16, 21], [-22, 24.5], [-30, 22], [-42, 26], [-60, 24], [-95, 30]], bridges: [[3.5, 21.6]] },
      { points: [[24, -100], [22, -62], [15, -48], [19, -34], [22, -24], [15.5, -16], [14, -11]], bridges: [[18, -36]] },
      { points: [[25, 19], [31, 25], [30, 34], [37, 42], [36, 60], [44, 100]], bridges: [[31, 30]] },
    ],
    hills: floorsOf([
      { h: 2.6, at: [-14, -34], size: [16, 9, -12] }, { h: 2.6, at: [36, -36], size: [13, 11, 20] }, { h: 2.2, at: [6, -50], size: [22, 9] },
      { h: 2.4, at: [-44, -4], size: [9, 15, 10] }, { h: 2.4, at: [46, 6], size: [8, 16, -8] }, { h: 2.2, at: [-22, 42], size: [14, 8, 15] },
      { h: 2.2, at: [24, 50], size: [12, 8, -20] }, { h: 1.5, at: [28, 2], size: [6, 5] }, { h: 1.4, at: [-24, -26], size: [7, 5] },
      { h: 1.3, at: [-21, 32], size: [6, 5] }, { h: 1.4, at: [20, 32], size: [5, 6] },
      { h: 2.4, at: [-52, 46], size: [14, 12] }, { h: 2.4, at: [60, 60], size: [16, 14] }, { h: 2.4, at: [-60, -48], size: [18, 14] }, { h: 2.4, at: [66, -40], size: [14, 20] },
    ]),
    rockShare: (x, z, floor) => (floor === 2 ? 0.62 : floor === 1 ? 0.12 : 0.012),
    forestShare: (x, z) => (Math.hypot(x, z) < 21 ? 0.24 : Math.hypot(x, z) < 32 ? 0.42 : 0.52),
    farmland: [
      { at: [-8, 28], size: 13, variant: 'field_1', rot: 0 }, { at: [-1, 30], size: 12, variant: 'field_2', rot: 1 }, { at: [9, 27], size: 13, variant: 'field_1', rot: 2 },
      { at: [16, 24], size: 9, variant: 'field_3', rot: 0 }, { at: [-6, 35], size: 11, variant: 'field_3', rot: 2 }, { at: [10, 34], size: 11, variant: 'field_1', rot: 0 },
      { at: [-9, 9], size: 12, variant: 'field_2', rot: 0 }, { at: [3, 8], size: 11, variant: 'field_1', rot: 2 }, { at: [-13, -7], size: 8, variant: 'field_3', rot: 1 },
      { at: [-21, 0], size: 13, variant: 'field_1', rot: 1 }, { at: [-20, -6], size: 9, variant: 'field_2', rot: 0 }, { at: [-22, 14], size: 10, variant: 'field_2', rot: 2 },
      { at: [21, -4], size: 9, variant: 'field_3', rot: 1 }, { at: [20, 11], size: 10, variant: 'field_1', rot: 1 }, { at: [-12, -18], size: 10, variant: 'field_2', rot: 1 },
      { at: [-9, -23], size: 8, variant: 'field_1', rot: 2 }, { at: [30, 10], size: 9 }, { at: [-34, 18], size: 11 }, { at: [14, 44], size: 12 }, { at: [-12, 48], size: 9 },
    ],
    // small fields on the land the empire grows into, sown last
    gardens: [
      { at: [11, 13], size: 9, variant: 'field_2', rot: 1 }, { at: [-3, 14], size: 11, variant: 'field_3', rot: 0 }, { at: [-13, 3], size: 9, variant: 'field_1', rot: 1 },
      { at: [7, -14.5], size: 7, variant: 'field_2', rot: 2 }, { at: [0, 19], size: 8, variant: 'field_1', rot: 0 },
    ],
    // way of the attackers outside the gate, from far to near (S13, S22)
    approach: [[31, 37], [24, 33.5], [17, 30], [11, 28.6], [6.4, 26.6]],
    hill: 0.76, // floors above the lake
    harbor: { at: [9.6, -0.6] },
  },

  fortress: {
    seed: 91,
    amplitude: 2.4,
    anchor: { q: -1, r: -5 },
    maze: [
      [7.5, 16.5], [7.5, 14.7], [4, 13.6], [0, 15], [-5, 13], [-9.5, 14], [-13.4, 10.8], [-12.8, 6.6], [-9.2, 5.4], [-7, 9], [-2.6, 9.8], [0.6, 6.6],
      [4.6, 8.2], [8.6, 10.8], [12.8, 9.6], [13.8, 5], [11, 1.8], [7.4, 4.4], [3.6, 3.6], [-0.4, 2.6], [-4, 4.6], [-8, 2.2], [-12.2, 1],
      [-14, -3.4], [-11.4, -7.4], [-7.4, -6.6], [-5.6, -2.8], [-1.4, -2], [3.4, -1.6], [8, -2], [10, -6], [7.6, -10], [3, -12.4], [-1.6, -13.8], [-5, -12.6],
    ],
    margin: 2.3,
    quarters: [{ at: [13, -1], r: 3 }, { at: [-15, 4], r: 2.6 }, { at: [-9, -10], r: 2.8 }, { at: [-2, 17.4], r: 2.4 }],
    ponds: [{ at: [9.4, 7], size: 3 }, { at: [-9.6, -2.6], size: 3 }],
    lakes: [
      { at: [-19, 4], size: 28, stretch: [0.8, 1.4], angle: 10, rough: 0.35 }, { at: [24, 12], size: 22, stretch: [1, 1.3] },
      { at: [-8, 38], size: 26, stretch: [1.5, 0.8] }, { at: [30, -18], size: 16 }, { at: [-38, -14], size: 20 }, { at: [40, 34], size: 24 },
    ],
    rivers: [
      { points: [[-19, 11], [-17.5, 17], [-11, 21.4], [-3, 20.4], [4, 22.2], [10, 21.4], [16, 19.6], [23, 22], [34, 24], [50, 20], [95, 30]], bridges: [[8, 21.8]] },
    ],
    hills: floorsOf([
      { h: 2.8, at: [2, -26], size: [22, 10] }, { h: 2.4, at: [-26, -20], size: [10, 9] }, { h: 2.6, at: [30, -34], size: [16, 12] },
      { h: 2.4, at: [-42, 10], size: [9, 18] }, { h: 2.4, at: [44, -2], size: [9, 16] }, { h: 2.2, at: [-30, 38], size: [13, 9] }, { h: 2.2, at: [22, 46], size: [16, 8] },
      { h: 2.4, at: [0, -50], size: [40, 12] }, { h: 2.4, at: [-60, -30], size: [18, 18] }, { h: 2.4, at: [62, 30], size: [14, 22] },
    ]),
    rockShare: (x, z, floor) => (floor === 2 ? 0.66 : floor === 1 ? 0.16 : 0.015),
    forestShare: (x, z) => (Math.hypot(x, z) < 21 ? 0.28 : 0.52),
    farmland: [
      { at: [0, 27], size: 13, variant: 'field_1', rot: 0 }, { at: [14, 27], size: 13, variant: 'field_2', rot: 1 }, { at: [20, 31], size: 10, variant: 'field_3', rot: 2 },
      { at: [2, 34], size: 11, variant: 'field_1', rot: 2 }, { at: [21, 2], size: 9, variant: 'field_1', rot: 1 }, { at: [-20, 24], size: 11, variant: 'field_2', rot: 0 },
    ],
    approach: [[20, 44], [15, 38], [8, 34], [5.5, 30], [7.5, 26.5]],
    hill: 0.76, // floors above the lake
    harbor: null,
  },
};

/**
 * Build a world: {land, terrain, path, base:{anchor, zone}, own:Set, harbor, bridge, approach}.
 * path runs from the spawnpoint to the hex in front of the base.
 */
export function buildWorld(name) {
  const w = WORLDS[name];
  const land = new Land({ seed: w.seed });
  const anchor = w.anchor;
  const zone = BASE_ZONE.map((o) => at(anchor, o));
  const end = at(anchor, DIRS[3]);
  const path = mazePath(w.maze, end, new Set(grow(zone, 1).keys()));
  const lanes = grow([...path, ...zone], 1);

  const reserve = (cells) => cells.forEach((k) => land.open.add(k));
  reserve([...lanes.keys()]);
  for (const p of w.ponds) for (const h of hexDisk(...Object.values(hexAt(p.at)), 3)) if (!lanes.has(keyOf(h))) land.open.delete(keyOf(h));
  const ponds = w.ponds.map((p) => land.lake(p));
  const lakes = w.lakes.map((l) => land.lake(l));
  const rivers = w.rivers.map((r) => land.river(r));

  const blocked = (h) => ['lake', 'river', 'bridge', 'rock'].includes(land.type(h));
  const gate = path[0];
  // in front of the gate the land stays free, so the gate looks onto the bridge
  const front = pos(path[0]).map((v, i) => v - pos(path[1])[i]);
  const outside = (h) => {
    const d = pos(h).map((v, i) => v - pos(gate)[i]);
    const along = (d[0] * front[0] + d[1] * front[1]) / Math.hypot(...front);
    return keyOf(h) !== keyOf(gate) && along > 0.2 && Math.hypot(...d) < 4.5;
  };
  const own = territory({ path, base: zone, extra: w.quarters, blocked, outside, seed: w.seed, margin: w.margin });
  // the way of the attackers: from far away over the bridge to the gate
  const bridge = rivers[0].bridges[0];
  const [far, near] = [...bridge.ends].sort((a, b) => pos(b)[1] - pos(a)[1]);
  const approach = [...w.approach, pos(far)];
  const road = grow([...approach.map(hexAt), near, gate], 1);
  reserve([...own, ...road.keys()]);
  for (const k of own) if (!road.has(k)) land.later.add(k);

  // the castle hill: level around the base zone and its entrance, a slope around that
  const hill = grow([...zone, end], 2);
  land.raise(w.hills, (h) => (hill.has(keyOf(h)) ? w.hill : own.has(keyOf(h)) ? 0 : undefined));
  land.farmland(w.farmland);
  land.rocks(w.rockShare);
  land.forest(w.forestShare);
  land.farmland(w.gardens ?? []);
  return { name, land, terrain: land.terrain({ amplitude: w.amplitude }), path, anchor, zone, end, own, ponds, lakes, bridge: { ...bridge, far, near }, approach, world: w };
}

export { hexKey, hexNeighbors };
