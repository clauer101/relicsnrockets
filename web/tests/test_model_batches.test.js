/**
 * Tests for js/world/scene/model_batches.js — instanced drawing of placed models
 * Run with: node tests/test_model_batches.test.js
 */

import * as THREE from 'three';
import { ModelBatches } from '../js/world/scene/model_batches.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
function near(a, b, eps = 1e-6) { if (Math.abs(a - b) > eps) throw new Error(`Expected ${b}, got ${a}`); }

/** A model: static base mesh, a turret node with a mesh, and a morph-target flag. */
function makeModel() {
  const root = new THREE.Group();
  const base = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.position.y = 1;
  turret.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  const flagGeo = new THREE.BoxGeometry();
  flagGeo.morphAttributes.position = [flagGeo.attributes.position.clone()];
  const flag = new THREE.Mesh(flagGeo, new THREE.MeshBasicMaterial());
  root.add(base, turret, flag);
  return root;
}
const template = makeModel();
function place(scene, x) {
  const copy = template.clone();
  copy.position.x = x;
  scene.add(copy);
  return { copy, animated: new Set([copy.getObjectByName('turret')]) };
}
const instanced = (scene) => scene.children.filter((o) => o.isInstancedMesh);
const xAt = (mesh, i) => {
  const m = new THREE.Matrix4();
  mesh.getMatrixAt(i, m);
  return new THREE.Vector3().setFromMatrixPosition(m).x;
};

test('copies of one type share one instanced mesh per part; morph meshes stay', () => {
  const scene = new THREE.Scene();
  const batches = new ModelBatches(scene);
  const a = place(scene, 0);
  const b = place(scene, 5);
  batches.add(template, a.copy, a.animated);
  batches.add(template, b.copy, b.animated);
  eq(instanced(scene).length, 2);
  eq(instanced(scene).map((m) => m.count), [2, 2]);
  eq(batches.stats(), { meshes: 2, copies: 2 });
  const visible = [];
  a.copy.traverse((o) => o.isMesh && o.visible && visible.push(o));
  eq(visible.length, 1); // only the flag is drawn by the copy itself
  near(xAt(instanced(scene)[0], 1), 5);
});
test('only dirty copies update their animated parts', () => {
  const scene = new THREE.Scene();
  const batches = new ModelBatches(scene);
  const a = place(scene, 0);
  const handle = batches.add(template, a.copy, a.animated);
  const turretMesh = instanced(scene)[1];
  a.copy.getObjectByName('turret').position.x = 2;
  batches.flush();
  near(xAt(turretMesh, 0), 0); // not marked: unchanged
  batches.markDirty(handle);
  batches.flush();
  near(xAt(turretMesh, 0), 2);
});
test('remove moves the last copy into the free slot', () => {
  const scene = new THREE.Scene();
  const batches = new ModelBatches(scene);
  const handles = [0, 5, 9].map((x) => { const p = place(scene, x); return batches.add(template, p.copy, p.animated); });
  batches.remove(handles[0]);
  const base = instanced(scene)[0];
  eq(base.count, 2);
  near(xAt(base, 0), 9);
  eq(handles[2].index, 0);
  batches.markDirty(handles[2]);
  batches.flush(); // the moved copy still writes to its new slot
  near(xAt(base, 0), 9);
  eq(batches.stats(), { meshes: 2, copies: 2 });
});
test('moving copies (critters) update every part when dirty', () => {
  const scene = new THREE.Scene();
  const batches = new ModelBatches(scene);
  const a = place(scene, 0);
  const handle = batches.add(template, a.copy, new Set(), { moving: true });
  a.copy.position.x = 7;
  batches.markDirty(handle);
  batches.flush();
  near(xAt(instanced(scene)[0], 0), 7); // the static base follows the moving copy
});
test('staticMorphs: morph meshes are batched in their rest pose, except kept ones', () => {
  const scene = new THREE.Scene();
  const batches = new ModelBatches(scene);
  const a = place(scene, 0);
  batches.add(template, a.copy, a.animated, { staticMorphs: true });
  eq(instanced(scene).length, 3);
  eq(Object.keys(instanced(scene)[2].geometry.morphAttributes).length, 0);
  const b = place(new THREE.Scene(), 0);
  const scene2 = b.copy.parent;
  const flag = b.copy.children[2];
  new ModelBatches(scene2).add(template.clone(), b.copy, b.animated, { staticMorphs: true, keep: new Set([flag]) });
  eq(flag.visible, true);
});
test('capacity grows beyond the initial size', () => {
  const scene = new THREE.Scene();
  const batches = new ModelBatches(scene);
  for (let i = 0; i < 9; i++) { const p = place(scene, i); batches.add(template, p.copy, p.animated); }
  eq(instanced(scene).length, 2);
  eq(instanced(scene)[0].count, 9);
  near(xAt(instanced(scene)[0], 8), 8);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
