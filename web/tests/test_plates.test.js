/** Base plates are cut back to the flat tile tops (js/world/scene/plates.js). Run: node tests/test_plates.test.js */

import assert from 'node:assert/strict';
import * as THREE from 'three';
import { trimPlates } from '../js/world/scene/plates.js';

// Two hexagons of radius 1.36 on the 1.4 grid (cells (0,0) and (1,0)), and a roof corner far out.
const corners = (cx, cz, y) => [0, 1, 2, 3, 4, 5].flatMap((i) => [cx + 1.36 * Math.cos((i * Math.PI) / 3), y, cz + 1.36 * Math.sin((i * Math.PI) / 3)]);
const east = { x: 2.1, z: (Math.sqrt(3) / 2) * 1.4 };
const geometry = new THREE.BufferGeometry().setAttribute('position',
  new THREE.Float32BufferAttribute([...corners(0, 0, 0.004), ...corners(east.x, east.z, 0.004), 1.36, 1, 0], 3));
const matrix = new THREE.Matrix4();
trimPlates([{ geometry, matrix }, { geometry, matrix }], [{ dq: 0, dr: 0 }, { dq: 1, dr: 0 }]);
const p = geometry.attributes.position;
for (let i = 0; i < 12; i++) {
  const [cx, cz] = i < 6 ? [0, 0] : [east.x, east.z];
  assert.ok(Math.abs(Math.hypot(p.getX(i) - cx, p.getZ(i) - cz) - 0.925 * 1.4) < 1e-5, `plate corner ${i}`);
}
assert.ok(Math.abs(p.getX(12) - 1.36) < 1e-6, 'higher parts stay');

console.log('plates: ok');
