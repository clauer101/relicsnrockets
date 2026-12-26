/**
 * Height profile of the season map, shared by all layers. Without one (old or no
 * terrain) every function is a no-op and the world is flat.
 *
 * Two ways to follow the ground:
 * - drape(): flat things (tiles, walls, paths, overlays) bend with it on the GPU.
 *   They keep their flat positions.
 * - groundHeight() / seatHeight(): upright things (buildings, towers, critters,
 *   labels) are moved up and keep their shape. Never combine with drape().
 */

import * as THREE from 'three';
import { createHeightField } from '../../../tools/terrain/heightfield.js';
import { terraceField } from '../../../tools/terrain/terraces.js';
import { HeightDrape, refineGeometry } from '../../../tools/terrain/drape.js';
import { hexCorners, hexKey, hexToPixel, parseKey } from '../../lib/hex.js';

/** Radius around a hex center that a building or tower stands on. */
export const FOOT_RADIUS = 0.85;
const COVER_MARGIN = 12;

const relief = new HeightDrape();
let field = null;
/** Hexes dug out to water level (harbors) and their centers. @type {Map<string, {x:number, y:number}>} */
let basins = new Map();
let covered = null; // THREE.Box2 the height texture covers
const patched = new WeakSet();
const refinedCache = new WeakMap();

/**
 * @param {{tiles?:{q:number, r:number, type:string}[], height?:object, seed?:number,
 *   terraces?:{levels:number[][], slopes:number[][]}}} data  GET /api/map/terrain
 */
export function setGround(data) {
  covered = null;
  field = null;
  if (!data?.height || !(data.height.amplitude > 0)) return;
  const tiles = new Map((data.tiles || []).map((t) => [hexKey(t.q, t.r), t]));
  field = data.terraces
    ? terraceField(data.terraces, data.height.amplitude)
    : createHeightField({ params: { seed: data.seed ?? 0 }, tiles }, data.height);
}

export const hasRelief = () => field !== null;

/** A basin is level up to its edge (1 = edge of the hex, 2 = center of the next one) and rises to the old ground behind it. */
const BASIN_LEVEL = 1.06;
const BASIN_BANK = 1.85;
const HEX_NORMALS = [30, 90, 150].map((a) => [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)]);

/** The height field with the basins cut into it. */
function heightAt(x, z) {
  let height = field(x, z);
  for (const c of basins.values()) {
    const dx = x - c.x;
    const dz = z - c.y;
    if (height === 0 || dx * dx + dz * dz > 4) continue; // out of reach of the bank
    const reach = Math.max(...HEX_NORMALS.map(([nx, nz]) => Math.abs(dx * nx + dz * nz))) / (Math.sqrt(3) / 2);
    height *= THREE.MathUtils.smoothstep(reach, BASIN_LEVEL, BASIN_BANK);
  }
  return height;
}

/** Dig the hexes out to water level, with a bank in the ground around them. @param {Iterable<string>} keys  hex keys */
export function setBasins(keys) {
  const next = new Map([...keys].map((key) => {
    const { q, r } = parseKey(key);
    return [key, hexToPixel(q, r, 1)];
  }));
  if (next.size === basins.size && [...next.keys()].every((k) => basins.has(k))) return;
  basins = next;
  covered = null; // sample the height texture again
}

export const groundHeight = (x, z) => (field ? heightAt(x, z) : 0);

/**
 * Highest and lowest ground under the footprints of the hexes. The bank of a basin next
 * to them counts for the lowest only: what stands there keeps its height.
 */
export function footing(cells) {
  if (!field) return { top: 0, bottom: 0 };
  let top = -Infinity;
  let bottom = Infinity;
  for (const { q, r } of cells) {
    const c = hexToPixel(q, r, 1);
    for (const p of [c, ...hexCorners(c.x, c.y, FOOT_RADIUS)]) {
      const h = heightAt(p.x, p.y);
      top = Math.max(top, basins.has(hexKey(q, r)) ? h : field(p.x, p.y));
      bottom = Math.min(bottom, h);
    }
  }
  return { top, bottom };
}

/** Height a level building stands at: the highest ground under any of its hexes. */
export const seatHeight = (cells) => footing(cells).top;

/** Extend the height texture over everything drawn (world x/z bounds). */
export function coverGround(minX, minZ, maxX, maxZ) {
  if (!field) return;
  const wanted = new THREE.Box2(new THREE.Vector2(minX, minZ), new THREE.Vector2(maxX, maxZ));
  if (covered?.containsBox(wanted)) return;
  covered = (covered ? wanted.union(covered) : wanted).clone().expandByScalar(COVER_MARGIN);
  const center = covered.getCenter(new THREE.Vector2());
  const size = covered.getSize(new THREE.Vector2());
  relief.update(heightAt, center.x, center.y, Math.max(size.x, size.y) / 2);
}

/**
 * Bend the meshes and lines below `object` with the ground.
 * @param {THREE.Object3D} object
 * @param {{shade?:boolean, level?:boolean}} [opts]  shade: hill tops a little lighter (terrain only);
 *   level: water, looks like the terrain around it but stays at height 0
 */
export function drape(object, { shade = false, level = false } = {}) {
  if (!field) return object;
  object.traverse((o) => {
    if (!o.material) return;
    for (const material of [o.material].flat()) {
      if (patched.has(material)) continue;
      patched.add(material);
      relief.patch(material, { shade, level });
    }
    o.customDepthMaterial = relief.depthMaterial;
    o.frustumCulled = false; // the bounds do not include the lift
  });
  return object;
}

/**
 * Geometry with triangles fine enough to bend; `geometry` itself without relief.
 * @param {THREE.BufferGeometry} geometry
 * @param {THREE.Matrix4} [matrix]  baked into the result
 */
export function bendable(geometry, matrix) {
  if (!field) return geometry;
  if (!refinedCache.has(geometry)) refinedCache.set(geometry, refineGeometry(geometry, matrix));
  return refinedCache.get(geometry);
}
