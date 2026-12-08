/**
 * Tests for setBuildingOpacity (world/scene/placeholders.js): fading a building and making it solid again must keep the
 * model's own blending (alpha smoke of the era bases stays transparent, effect cards cast no shadow).
 * Run with: node tests/test_building_opacity.test.js
 */

import * as THREE from 'three';
import { createBuildingPlaceholder, attachBuildingModel, setBuildingOpacity } from '../js/world/scene/placeholders.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b, what) {
  if (a !== b) throw new Error(`${what}: expected ${b}, got ${a}`);
}

function building() {
  const group = createBuildingPlaceholder([{ dq: 0, dr: 0 }], { opacity: 0.45 });
  const model = new THREE.Group();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  wall.castShadow = true;
  const smoke = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false }));
  smoke.castShadow = false;
  model.add(wall, smoke);
  attachBuildingModel(group, model, { x: 0, z: 0 });
  return { group, wall, smoke };
}

test('under construction: everything see-through, no shadows', () => {
  const { wall, smoke } = building();
  eq(wall.material.transparent, true, 'wall transparent');
  eq(wall.material.opacity, 0.45, 'wall opacity');
  eq(wall.castShadow, false, 'wall shadow');
  eq(smoke.material.depthWrite, false, 'smoke depthWrite');
});

test('finished: opaque parts solid again, smoke keeps alpha blending and casts no shadow', () => {
  const { group, wall, smoke } = building();
  setBuildingOpacity(group, 1);
  eq(wall.material.transparent, false, 'wall transparent');
  eq(wall.material.depthWrite, true, 'wall depthWrite');
  eq(wall.castShadow, true, 'wall shadow');
  eq(smoke.material.transparent, true, 'smoke transparent');
  eq(smoke.material.depthWrite, false, 'smoke depthWrite');
  eq(smoke.material.opacity, 1, 'smoke opacity');
  eq(smoke.castShadow, false, 'smoke shadow');
});

test('placeholder parts cast shadows when solid', () => {
  const group = createBuildingPlaceholder([{ dq: 0, dr: 0 }]);
  const meshes = [];
  group.traverse((o) => o.isMesh && meshes.push(o));
  eq(meshes.every((m) => m.castShadow), true, 'placeholder shadows');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
