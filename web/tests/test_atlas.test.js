/**
 * Tests for js/world/scene/atlas.js and the handling of compressed textures
 * Run with: node tests/test_atlas.test.js
 */

import * as THREE from 'three';
import { atlasSkinnedMaterials, packRects } from '../js/world/scene/atlas.js';
import { capTextureSize } from '../js/world/scene/model_loader.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test('packRects: sheet is a power of two and holds every rect without overlap', () => {
  const sizes = [{ w: 256, h: 256 }, { w: 256, h: 256 }, { w: 32, h: 4 }, { w: 64, h: 4 }];
  const { width, height, rects } = packRects(sizes);
  eq([Math.log2(width) % 1, Math.log2(height) % 1], [0, 0]);
  rects.forEach((r, i) => {
    eq([r.w, r.h], [sizes[i].w, sizes[i].h]);
    eq(r.x >= 0 && r.y >= 0 && r.x + r.w <= width && r.y + r.h <= height, true);
    rects.slice(i + 1).forEach((o) => eq(overlap(r, o), false));
  });
});

test('packRects: rects keep a border so neighbors cannot bleed into each other', () => {
  const { rects } = packRects([{ w: 16, h: 16 }, { w: 16, h: 16 }]);
  const gap = Math.max(Math.abs(rects[0].x - rects[1].x) - 16, Math.abs(rects[0].y - rects[1].y) - 16);
  eq(gap >= 4, true);
});

const ktx2 = (size) => new THREE.CompressedTexture([{ data: new Uint8Array(16), width: size, height: size }], size, size);

test('atlasSkinnedMaterials: compressed textures cannot be drawn on a canvas, the materials stay', () => {
  const root = new THREE.Group();
  const mats = [256, 512].map((size) => new THREE.MeshStandardMaterial({ map: ktx2(size) }));
  root.add(...mats.map((m) => new THREE.SkinnedMesh(new THREE.BoxGeometry(), m)));
  atlasSkinnedMaterials(root);
  eq(root.children.map((o, i) => o.material === mats[i]), [true, true]);
});

test('capTextureSize: compressed textures stay as delivered', () => {
  const map = ktx2(2048);
  const image = map.image;
  capTextureSize(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map })), 512);
  eq(map.image === image, true);
});

test('packRects: one rect still works', () => {
  const { rects } = packRects([{ w: 100, h: 50 }]);
  eq([rects[0].w, rects[0].h], [100, 50]);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
