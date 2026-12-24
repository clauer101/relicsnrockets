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
import { hexCorners, hexKey, hexToPixel } from '../../lib/hex.js';

/** Radius around a hex center that a building or tower stands on. */
export const FOOT_RADIUS = 0.85;
const COVER_MARGIN = 12;

const relief = new HeightDrape();
let field = null;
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

export const groundHeight = (x, z) => (field ? field(x, z) : 0);

/** Highest and lowest ground under the footprints of the hexes. */
export function footing(cells) {
  if (!field) return { top: 0, bottom: 0 };
  let top = -Infinity;
  let bottom = Infinity;
  for (const { q, r } of cells) {
    const c = hexToPixel(q, r, 1);
    for (const p of [c, ...hexCorners(c.x, c.y, FOOT_RADIUS)]) {
      const h = field(p.x, p.y);
      top = Math.max(top, h);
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
  relief.update(field, center.x, center.y, Math.max(size.x, size.y) / 2);
}

/**
 * Bend the meshes and lines below `object` with the ground.
 * @param {THREE.Object3D} object
 * @param {{shade?:boolean}} [opts]  shade: hill tops a little lighter (terrain only)
 */
export function drape(object, { shade = false } = {}) {
  if (!field) return object;
  object.traverse((o) => {
    if (!o.material) return;
    for (const material of [o.material].flat()) {
      if (patched.has(material)) continue;
      patched.add(material);
      relief.patch(material, { shade });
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
