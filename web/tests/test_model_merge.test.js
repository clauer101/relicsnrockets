/**
 * Tests for the draw-call reductions in js/world/scene/models.js
 * Run with: node tests/test_model_merge.test.js
 */

import * as THREE from 'three';
import { unifyColorMaterials, mergeSkinnedByMaterial } from '../js/world/scene/models.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
function near(a, b, eps = 1e-6) { if (Math.abs(a - b) > eps) throw new Error(`Expected ${b}, got ${a}`); }

const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, ...opts });
const box = (m) => new THREE.Mesh(new THREE.BoxGeometry(), m);

test('materials differing only in color share one; colors move to vertex colors', () => {
  const root = new THREE.Group();
  const red = box(mat(0xff0000));
  const blue = box(mat(0x0000ff));
  root.add(red, blue);
  unifyColorMaterials(root);
  eq(red.material === blue.material, true);
  eq(red.material.vertexColors, true);
  near(red.material.color.r, 1);
  const c = red.geometry.attributes.color;
  near(c.getX(0), 1);
  near(c.getZ(0), 0);
  near(blue.geometry.attributes.color.getZ(0), 1);
});
test('materials that differ in anything else stay separate', () => {
  const root = new THREE.Group();
  const a = box(mat(0xff0000, { roughness: 0.2 }));
  const b = box(mat(0x00ff00, { roughness: 0.9 }));
  const tex = new THREE.Texture();
  const c = box(mat(0xff0000, { map: tex }));
  root.add(a, b, c);
  unifyColorMaterials(root);
  eq(new Set([a.material, b.material, c.material]).size, 3);
  eq(a.geometry.attributes.color, undefined);
});
test('a geometry shared by two colors is split', () => {
  const root = new THREE.Group();
  const g = new THREE.BoxGeometry();
  const a = new THREE.Mesh(g, mat(0xff0000));
  const b = new THREE.Mesh(g, mat(0x0000ff));
  root.add(a, b);
  unifyColorMaterials(root);
  eq(a.geometry === b.geometry, false);
  near(a.geometry.attributes.color.getX(0), 1);
  near(b.geometry.attributes.color.getX(0), 0);
});
test('skinned parts with one skeleton and material merge into one mesh', () => {
  const root = new THREE.Group();
  const bone = new THREE.Bone();
  root.add(bone);
  const skinned = (m) => {
    const geo = new THREE.BoxGeometry();
    const n = geo.attributes.position.count;
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(n * 4).fill(0), 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 ? 0 : 1)), 4));
    const mesh = new THREE.SkinnedMesh(geo, m);
    root.add(mesh);
    mesh.bind(new THREE.Skeleton([bone]));
    return mesh;
  };
  const m = mat(0xffffff);
  skinned(m);
  skinned(m);
  skinned(mat(0x00ff00, { roughness: 0.3 }));
  mergeSkinnedByMaterial(root);
  const meshes = root.children.filter((o) => o.isSkinnedMesh);
  eq(meshes.length, 2);
  eq(meshes.some((o) => o.geometry.attributes.position.count === 48), true);
});

function skinnedOn(root, skeleton, boneIndex, m) {
  const geo = new THREE.BoxGeometry();
  const n = geo.attributes.position.count;
  geo.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(new Array(n * 4).fill(boneIndex), 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 ? 0 : 1)), 4));
  const mesh = new THREE.SkinnedMesh(geo, m);
  root.add(mesh);
  mesh.bind(skeleton, new THREE.Matrix4()); // with a bind matrix the given inverses are kept
  return mesh;
}
test('skinned parts of different skeletons merge onto one skeleton with remapped bone indices', () => {
  const root = new THREE.Group();
  const horse = [new THREE.Bone(), new THREE.Bone()];
  const rider = [new THREE.Bone(), new THREE.Bone(), new THREE.Bone()];
  root.add(...horse, ...rider);
  const m = mat(0xffffff);
  skinnedOn(root, new THREE.Skeleton(horse), 1, m);
  skinnedOn(root, new THREE.Skeleton(rider), 2, m);
  mergeSkinnedByMaterial(root);
  const [merged, ...rest] = root.children.filter((o) => o.isSkinnedMesh);
  eq(rest.length, 0);
  eq(merged.skeleton.bones, [...horse, ...rider]);
  const index = merged.geometry.attributes.skinIndex;
  eq([index.getX(0), index.getX(24)], [1, 2 + horse.length]);
});
test('skinned parts keep separate skeletons when a bone has two different bind poses', () => {
  const root = new THREE.Group();
  const shared = new THREE.Bone();
  root.add(shared);
  const m = mat(0xffffff);
  skinnedOn(root, new THREE.Skeleton([shared], [new THREE.Matrix4()]), 0, m);
  skinnedOn(root, new THREE.Skeleton([shared], [new THREE.Matrix4().makeTranslation(1, 0, 0)]), 0, m);
  mergeSkinnedByMaterial(root);
  eq(root.children.filter((o) => o.isSkinnedMesh).length, 2);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
