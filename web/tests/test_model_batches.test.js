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

// ── Level of detail: setActive, double remove, morph poses ───────────────────

test('setActive takes a copy out of its slots and puts it back; an empty mesh is not visible', () => {
  const scene = new THREE.Scene();
  const batches = new ModelBatches(scene);
  const [a, b] = [0, 5].map((x) => place(scene, x));
  const ha = batches.add(template, a.copy, a.animated);
  const hb = batches.add(template, b.copy, b.animated);
  batches.setActive(ha, false);
  eq(instanced(scene).map((m) => m.count), [1, 1]);
  near(xAt(instanced(scene)[0], 0), 5); // the last copy moved into the free slot
  batches.setActive(hb, false);
  eq(instanced(scene).map((m) => [m.count, m.visible]), [[0, false], [0, false]]);
  eq(batches.stats(), { meshes: 0, copies: 0 });
  batches.setActive(ha, true);
  batches.setActive(ha, true); // twice: no second slot
  eq(instanced(scene).map((m) => [m.count, m.visible]), [[1, true], [1, true]]);
  near(xAt(instanced(scene)[0], 0), 0);
});
test('remove twice is safe and a removed copy stays out', () => {
  const scene = new THREE.Scene();
  const batches = new ModelBatches(scene);
  const [a, b] = [0, 5].map((x) => place(scene, x));
  const ha = batches.add(template, a.copy, a.animated);
  batches.add(template, b.copy, b.animated);
  batches.remove(ha);
  batches.remove(ha);
  batches.setActive(ha, true);
  eq(instanced(scene)[0].count, 1);
  near(xAt(instanced(scene)[0], 0), 5);
  // a detached copy is removed without touching the others
  const hc = batches.add(template, place(scene, 9).copy, new Set());
  batches.setActive(hc, false);
  batches.remove(hc);
  eq(instanced(scene)[0].count, 1);
});

/** A far critter: one mesh with 3 pose targets (4 poses). */
function makeFar() {
  const root = new THREE.Group();
  const geo = new THREE.BoxGeometry();
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = [0, 1, 2].map(() => geo.attributes.position.clone());
  root.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial()));
  return root;
}
const rowOf = (mesh, i) => Array.from(mesh.morphTexture.image.data.slice(i * 4, i * 4 + 4));

test('morphs: per-copy weights live in the morph texture, base influence 1', () => {
  const far = makeFar();
  const scene = new THREE.Scene();
  const batches = new ModelBatches(scene);
  const handles = [0, 5, 9].map((x) => {
    const copy = far.clone();
    copy.position.x = x;
    scene.add(copy);
    return batches.add(far, copy, new Set(), { morphs: true, moving: true });
  });
  const mesh = instanced(scene)[0];
  eq(mesh.morphTexture.image.width, 4);
  eq(mesh.geometry.morphAttributes.position.length, 3); // targets kept (rest geometry would drop them)
  batches.setMorph(handles[1], [0.25, 0.75, 0]);
  eq(rowOf(mesh, 1), [1, 0.25, 0.75, 0]);
  eq(rowOf(mesh, 0), [1, 0, 0, 0]);
  // removing the first copy moves the last one's row (and its weights) into slot 0
  batches.setMorph(handles[2], [0, 0, 1]);
  batches.remove(handles[0]);
  eq(rowOf(mesh, 0), [1, 0, 0, 1]);
  eq(rowOf(mesh, 1), [1, 0.25, 0.75, 0]);
});
test('morphs: weights survive detach/attach and capacity growth', () => {
  const far = makeFar();
  const scene = new THREE.Scene();
  const batches = new ModelBatches(scene);
  const h0 = batches.add(far, (() => { const c = far.clone(); scene.add(c); return c; })(), new Set(), { morphs: true });
  batches.setMorph(h0, [1, 0, 0]);
  batches.setActive(h0, false);
  batches.setActive(h0, true);
  eq(rowOf(instanced(scene)[0], 0), [1, 1, 0, 0]);
  for (let i = 0; i < 9; i++) { // grows past the initial capacity of 4
    const c = far.clone();
    scene.add(c);
    batches.setMorph(batches.add(far, c, new Set(), { morphs: true }), [0, i / 10, 0]);
  }
  const mesh = instanced(scene)[0];
  eq(mesh.count, 10);
  eq(mesh.morphTexture.image.height >= 10, true);
  eq(rowOf(mesh, 0), [1, 1, 0, 0]);
  near(rowOf(mesh, 5)[2], 0.4, 1e-6);
});
test('meshRoot: near and far of one object are batched separately', () => {
  const scene = new THREE.Scene();
  const group = new THREE.Group();
  const near = template.clone();
  const far = makeFar();
  group.add(near, far);
  scene.add(group);
  const batches = new ModelBatches(scene);
  batches.add('near', group, new Set(), { meshRoot: near });
  batches.add('far', group, new Set(), { meshRoot: far, morphs: true });
  eq(instanced(scene).length, 3); // base + turret (flag stays) / far body
  eq(far.children[0].visible, false);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
