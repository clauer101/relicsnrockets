/**
 * Terraced relief (terrain.height.style: terraces): sea level and two floors.
 * Tiles are flat, except slope tiles, which join different floors and cannot be
 * built on. A slope may span both floors in one tile.
 *
 * `buildTerraces` decides floor and slope per hex (at the season wipe, and in the
 * designer preview); `terraceField` turns that into heights. The alternative
 * style is heightfield.js. Pure module (browser and node).
 */

import { hexCorners, hexDisk, hexKey, hexToPixel, pixelToHex, hexNeighbors } from '../../js/lib/hex.js';
import { spawnSlots, valueNoise } from './generator.js';

const WATER_TYPES = new Set(['lake', 'river', 'bridge']);
const HEX_STEP = Math.sqrt(3);
/** Noise values from which a hex lies on the first and on the second floor. */
const THRESHOLDS = [0.5, 0.64];
/** How far `density` moves the thresholds over its whole range. */
const DENSITY_SPAN = 0.4;
/** Flat strip inside a slope tile's rim, so the height texture cannot bend the flat neighbor. */
const RIM = 0.2;
/** Median passes over the floors. */
const SMOOTHING = 3;
/** Radius of the smallest level area of a raised floor. */
const MIN_WIDTH = 2;
/** A first floor this close to both sea level and the second floor is removed. */
const BAND = 2;


/**
 * @param {{params:{seed:number, radius:number, spawnSpacing:number, spawnClear:number}, tiles:Map<string,{type:string}>}} world
 * @param {{wavelength?:number, shore?:number}} [options]  shore: hexes from the water that stay at sea level,
 *   density: 0-2, how often the land rises; up to 1 more of it is raised, above 1 the hills get
 *   smaller and more ragged, so there are more of them (and more slopes)
 * @returns {{levels:number[][], slopes:number[][]}} [q, r, floor] of every raised hex, [q, r] of every slope
 */
export function buildTerraces(world, { wavelength = 10, shore = 2, density = 0.5 } = {}) {
  const { seed, radius, spawnSpacing, spawnClear } = world.params;
  const noise = valueNoise(seed + 303);
  const crowd = Math.max(0, density - 1); // 0-1: how far beyond "much raised land"
  const scale = (wavelength * HEX_STEP) / (1 + crowd);
  const passes = Math.round(SMOOTHING * (1 - crowd));
  const minWidth = crowd > 0.5 ? 1 : MIN_WIDTH;
  const cells = hexDisk(0, 0, radius);
  const inside = new Set(cells.map((c) => hexKey(c.q, c.r)));
  const water = new Set([...world.tiles].filter(([, t]) => WATER_TYPES.has(t.type)).map(([k]) => k));
  const nearWater = (q, r, reach) => hexDisk(q, r, reach).some((h) => water.has(hexKey(h.q, h.r)));

  const floorOf = ({ q, r }) => {
    const p = hexToPixel(q, r, 1);
    const h = noise(p.x / scale, p.y / scale) * 0.8 + noise((p.x * 2.1) / scale, (p.y * 2.1) / scale) * 0.2;
    return THRESHOLDS.filter((t) => h >= t + (0.5 - Math.min(1, density)) * DENSITY_SPAN).length;
  };
  const reach = Math.max(0, Math.round(shore) - 1); // shore 1: slopes may start at the water
  const shoreline = new Set(cells.filter((c) => nearWater(c.q, c.r, reach)).map((c) => hexKey(c.q, c.r)));
  const raw = new Map(cells.map((c) => [hexKey(c.q, c.r), shoreline.has(hexKey(c.q, c.r)) ? 0 : floorOf(c)]));

  const floorAt = (map, h) => map.get(hexKey(h.q, h.r)) ?? 0;

  // Fewer slopes: ragged borders are evened out (median of a hex and its neighbors)
  let smooth = raw;
  for (let pass = 0; pass < passes; pass++) {
    smooth = new Map(cells.map(({ q, r }) => {
      const k = hexKey(q, r);
      if (shoreline.has(k)) return [k, 0];
      const floors = [{ q, r }, ...hexNeighbors(q, r)]
        .map((h) => (inside.has(hexKey(h.q, h.r)) ? floorAt(smooth, h) : raw.get(k))).sort();
      return [k, floors[3]];
    }));
  }

  // The land around a spawn position is one level area: the slopes start outside the clearing
  for (const slot of spawnSlots(radius, spawnSpacing, spawnClear)) {
    const floor = nearWater(slot.q, slot.r, spawnClear + 1 + reach) ? 0 : floorOf(slot);
    for (const h of hexDisk(slot.q, slot.r, spawnClear + 1)) {
      const k = hexKey(h.q, h.r);
      if (inside.has(k)) smooth.set(k, floor);
    }
  }

  /** A floor is only kept where it is `minWidth` hexes around some hex wide: no specks, no narrow tongues. */
  const widen = (map) => {
    const floors = new Map();
    for (const floor of [1, 2]) {
      for (const { q, r } of cells) {
        const block = hexDisk(q, r, minWidth).map((h) => hexKey(h.q, h.r)).filter((k) => inside.has(k));
        if (block.every((k) => map.get(k) >= floor)) for (const k of block) floors.set(k, floor);
      }
    }
    return floors;
  };
  let floors = widen(smooth);

  // A narrow first floor between sea level and the second would be two rows of slopes: one slope climbs both
  const band = cells.filter(({ q, r }) => {
    if (floorAt(floors, { q, r }) !== 1) return false;
    const near = hexDisk(q, r, BAND).filter((h) => inside.has(hexKey(h.q, h.r))).map((h) => floorAt(floors, h));
    return near.includes(0) && near.includes(2);
  });
  for (const { q, r } of band) floors.set(hexKey(q, r), 0);
  floors = widen(new Map(cells.map((c) => [hexKey(c.q, c.r), floorAt(floors, c)])));

  const levels = [];
  const slopes = [];
  for (const { q, r } of cells) {
    const floor = floors.get(hexKey(q, r)) ?? 0;
    if (!floor) continue;
    levels.push([q, r, floor]);
    // The upper side of a step is the slope, so water and sea level stay flat
    const lower = hexNeighbors(q, r).some((h) => inside.has(hexKey(h.q, h.r)) && (floors.get(hexKey(h.q, h.r)) ?? 0) < floor);
    if (lower) slopes.push([q, r]);
  }
  return { levels, slopes };
}

/**
 * The terrain without forest, field and rock on slope hexes: slopes are bare.
 * A rock formation goes as a whole, its model covers all its hexes.
 * @param {Map<string, {type:string, anchor?:number[]}>} tiles
 * @param {number[][]} slopes
 * @returns {Map<string, object>} a new map
 */
export function clearSlopes(tiles, slopes) {
  const steep = new Set(slopes.map(([q, r]) => hexKey(q, r)));
  const rocks = new Set([...steep].map((k) => tiles.get(k)).filter((t) => t?.type === 'rock').map((t) => t.anchor.join(',')));
  return new Map([...tiles].filter(([k, t]) => {
    if (t.type === 'rock') return !rocks.has(t.anchor.join(','));
    return !((t.type === 'forest' || t.type === 'field') && steep.has(k));
  }));
}

/**
 * @param {{levels:number[][], slopes:number[][]}} terraces
 * @param {number} amplitude  height of the second floor
 * @returns {(x:number, z:number) => number} height at a world position
 */
export function terraceField({ levels, slopes }, amplitude) {
  const floors = new Map(levels.map(([q, r, floor]) => [hexKey(q, r), floor]));
  const steep = new Set(slopes.map(([q, r]) => hexKey(q, r)));
  const step = amplitude / 2;
  const floorAt = (h) => floors.get(hexKey(h.q, h.r)) ?? 0;
  const shapes = new Map(); // slope hex -> corner and center heights

  /** A corner takes the floor of a flat hex touching it; between slopes only, their mean. */
  const cornerFloor = (corner, center) => {
    const out = Math.atan2(corner.y - center.y, corner.x - center.x);
    const touching = [0, 1, -1].map((n) => {
      const angle = out + (n * 2 * Math.PI) / 3;
      return pixelToHex(corner.x + 0.3 * Math.cos(angle), corner.y + 0.3 * Math.sin(angle), 1);
    });
    const flat = touching.find((h) => !steep.has(hexKey(h.q, h.r)));
    return flat ? floorAt(flat) : touching.reduce((sum, h) => sum + floorAt(h), 0) / 3;
  };

  const shape = (hex) => {
    const id = hexKey(hex.q, hex.r);
    if (!shapes.has(id)) {
      const center = hexToPixel(hex.q, hex.r, 1);
      const corners = hexCorners(center.x, center.y, 1);
      const heights = corners.map((c) => cornerFloor(c, center) * step);
      shapes.set(id, { center, corners, heights, middle: heights.reduce((a, b) => a + b, 0) / 6 });
    }
    return shapes.get(id);
  };

  return (x, z) => {
    const hex = pixelToHex(x, z, 1);
    if (!steep.has(hexKey(hex.q, hex.r))) return floorAt(hex) * step;
    const { center, corners, heights, middle } = shape(hex);
    const px = x - center.x;
    const pz = z - center.y;
    // Barycentric weights in the triangle (center, corner i, corner i + 1) that holds the point
    let best = null;
    for (let i = 0; i < 6; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 6];
      const ax = a.x - center.x;
      const az = a.y - center.y;
      const bx = b.x - center.x;
      const bz = b.y - center.y;
      const det = ax * bz - az * bx;
      const u = (px * bz - pz * bx) / det;
      const v = (ax * pz - az * px) / det;
      if (!best || Math.min(u, v) > best.fit) best = { i, u, v, fit: Math.min(u, v) };
    }
    const u = Math.max(0, best.u);
    const v = Math.max(0, best.v);
    if (u + v === 0) return middle;
    const rim = (heights[best.i] * u + heights[(best.i + 1) % 6] * v) / (u + v);
    return middle + (rim - middle) * Math.min(1, (u + v) / (1 - RIM));
  };
}
