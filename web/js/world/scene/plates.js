/**
 * Base plates of the building models: one hexagon per footprint tile, a little
 * wider than the flat top of a tile. They are cut back to exactly that top, so
 * the beveled rim of the tile and the groove to the neighbors stay visible.
 */

import * as THREE from 'three';
import { hexToPixel } from '../../lib/hex.js';
import { BUILDING_GRID, TILE_TOP_RADIUS } from './model_rules.js';

/** Model space: everything up to here belongs to the plate (top at 0.004, ground details). */
const PLATE_HEIGHT = 0.06;
const EDGE_ANGLES = [30, 90, 150].map((a) => [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)]);

/** Hex radius (flat top) that just contains the point (x, z) relative to the center. */
const radiusOf = (x, z) => Math.max(...EDGE_ANGLES.map(([c, s]) => Math.abs(x * c + z * s))) / (Math.sqrt(3) / 2);

/**
 * Pull the low vertices that reach past their tile's top back to its edge. Changes the geometry.
 * @param {{geometry:THREE.BufferGeometry, matrix:THREE.Matrix4}[]} parts  matrix: geometry -> model space
 * @param {{dq:number, dr:number}[]} footprint
 */
export function trimPlates(parts, footprint) {
  const centers = footprint.map(({ dq, dr }) => hexToPixel(dq, dr, BUILDING_GRID));
  const limit = TILE_TOP_RADIUS * BUILDING_GRID;
  const done = new Set();
  const point = new THREE.Vector3();
  const back = new THREE.Matrix4();
  for (const { geometry, matrix } of parts) {
    if (done.has(geometry)) continue;
    done.add(geometry);
    back.copy(matrix).invert();
    const position = geometry.attributes.position;
    let changed = false;
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(matrix);
      if (point.y > PLATE_HEIGHT) continue;
      let center = centers[0];
      for (const c of centers) {
        if (Math.hypot(point.x - c.x, point.z - c.y) < Math.hypot(point.x - center.x, point.z - center.y)) center = c;
      }
      const radius = radiusOf(point.x - center.x, point.z - center.y);
      if (radius <= limit) continue;
      point.x = center.x + ((point.x - center.x) * limit) / radius;
      point.z = center.y + ((point.z - center.y) * limit) / radius;
      point.applyMatrix4(back);
      position.setXYZ(i, point.x, point.y, point.z);
      changed = true;
    }
    if (changed) {
      position.needsUpdate = true;
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
    }
  }
}

/** trimPlates() for every mesh below `root`, whose space is the model space. */
export function trimObjectPlates(root, footprint) {
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const parts = [];
  root.traverse((o) => o.isMesh && parts.push({ geometry: o.geometry, matrix: toRoot.clone().multiply(o.matrixWorld) }));
  trimPlates(parts, footprint);
}
