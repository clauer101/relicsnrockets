/**
 * Procedural stand-ins for entities without a delivered GLB (castle, spawnpoint)
 * and for towers while their model is still loading.
 *
 * Every placeholder has its origin on the tile surface at the hex center, like
 * a placed model (see placeNormalized).
 */

import * as THREE from 'three';

const _materials = new Map();
function mat(color, opts = {}) {
  const key = `${color}/${JSON.stringify(opts)}`;
  if (!_materials.has(key)) _materials.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...opts }));
  return _materials.get(key);
}

function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y + h / 2, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** Castle: block keep with four corner towers and a banner in the era color. */
export function createCastle(eraColor = '#8B7355') {
  const stone = mat(0x9a948a);
  const dark = mat(0x6e6a63);
  const g = new THREE.Group();
  g.add(box(0.9, 0.45, 0.9, stone));
  for (const [x, z] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) {
    g.add(box(0.26, 0.7, 0.26, dark, x, 0, z));
  }
  g.add(box(0.45, 0.95, 0.45, stone));
  const pole = box(0.03, 0.5, 0.03, dark, 0, 0.95, 0);
  const banner = box(0.3, 0.18, 0.02, mat(eraColor), 0.165, 1.25, 0);
  g.add(pole, banner);
  return g;
}

/** Spawnpoint: stone portal arch with a glowing inner plane. */
export function createSpawnpoint() {
  const stone = mat(0x7d7468);
  const g = new THREE.Group();
  g.add(box(0.16, 0.8, 0.16, stone, -0.35, 0, 0));
  g.add(box(0.16, 0.8, 0.16, stone, 0.35, 0, 0));
  g.add(box(0.86, 0.16, 0.2, stone, 0, 0.8, 0));
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.54, 0.78),
    mat(0x7c4dff, { emissive: 0x5a2fd6, emissiveIntensity: 1.2, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
  );
  glow.position.y = 0.41;
  g.add(glow);
  return g;
}

/** Neutral tower stand-in (missing model or still loading). */
export function createTowerPlaceholder() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.9, 8), mat(0x8b949e, { transparent: true, opacity: 0.7 }));
  body.position.y = 0.45;
  body.castShadow = true;
  g.add(body);
  return g;
}

/** Generic critter stand-in (model loading or missing). Height ≈ 0.6. */
export function createCritterPlaceholder() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.28, 4, 10), mat(0xb0503f));
  body.position.y = 0.3;
  body.castShadow = true;
  g.add(body);
  return g;
}

/** Ruler stand-in: golden capsule with a crown. Height ≈ 0.85. */
export function createRulerPlaceholder() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.36, 4, 12), mat(0x6b3fa0));
  body.position.y = 0.38;
  body.castShadow = true;
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.11, 0.1, 6, 1, true), mat(0xe3b341, { metalness: 0.6, side: THREE.DoubleSide }));
  crown.position.y = 0.8;
  g.add(body, crown);
  return g;
}

/** CARGO stand-in: crate cart. Height ≈ 0.55, length ≈ 0.9. */
export function createCargoPlaceholder() {
  const wood = mat(0x8a5a2b);
  const g = new THREE.Group();
  g.add(box(0.5, 0.12, 0.9, mat(0x5c3a1e), 0, 0.12, 0));
  g.add(box(0.36, 0.3, 0.36, wood, 0, 0.24, -0.18));
  g.add(box(0.3, 0.24, 0.3, wood, 0, 0.24, 0.22));
  for (const [x, z] of [[-0.27, -0.3], [0.27, -0.3], [-0.27, 0.3], [0.27, 0.3]]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 12).rotateZ(Math.PI / 2), mat(0x3b2a1a));
    wheel.position.set(x, 0.11, z);
    g.add(wheel);
  }
  return g;
}

/** Dispose geometries of a placeholder (materials are shared and kept). */
export function disposePlaceholder(obj) {
  obj.traverse((o) => o.isMesh && o.geometry.dispose());
}
