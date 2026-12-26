/**
 * Tests for js/world/quality.js (quality profiles) and simplifyMaterials in js/world/scene/models.js
 * Run with: node tests/test_quality.test.js
 */

import * as THREE from 'three';
import { PHONE_SHORT_SIDE, PROFILES, qualityName } from '../js/world/quality.js';
import { simplifyMaterials } from '../js/world/scene/models.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const PHONE = { coarse: true, shortSide: 390 };
const TABLET = { coarse: true, shortSide: 820 };
const DESKTOP = { coarse: false, shortSide: 1080 };

test('qualityName: without a choice a phone starts on low, tablets and desktops on high', () => {
  eq(qualityName('', PHONE, null), 'low');
  eq(qualityName('', TABLET, null), 'high');
  eq(qualityName('', DESKTOP, null), 'high');
});

test('qualityName: a touch screen on a small window is not a phone without a coarse pointer', () => {
  eq(qualityName('', { coarse: false, shortSide: 390 }, null), 'high');
  eq(qualityName('', { coarse: true, shortSide: PHONE_SHORT_SIDE }, null), 'high'); // the limit itself is a tablet
  eq(qualityName('', { coarse: true, shortSide: PHONE_SHORT_SIDE - 1 }, null), 'low');
});

test('qualityName: the stored choice wins over the device, unknown values are ignored', () => {
  eq(qualityName('', PHONE, 'high'), 'high');
  eq(qualityName('', DESKTOP, 'low'), 'low');
  eq(qualityName('', PHONE, 'bogus'), 'low');
  eq(qualityName('', DESKTOP, 'constructor'), 'high'); // not an inherited property of the profile table
});

test('qualityName: ?quality= wins over the choice and the device', () => {
  eq(qualityName('?quality=low', DESKTOP, 'high'), 'low');
  eq(qualityName('?x=1&quality=high', PHONE, 'low'), 'high');
  eq(qualityName('?quality=bogus', PHONE, 'high'), 'high');
});

test('profiles: low drops shadows, MSAA, animated fire, detail and pixel ratio', () => {
  const { high, low } = PROFILES;
  eq(high, { shadows: true, ambient: true, antialias: true, simpleMaterials: false, models: 'hi', maxPixelRatio: 2 });
  eq(low, { shadows: false, ambient: false, antialias: false, simpleMaterials: true, models: 'low', maxPixelRatio: 1.5 });
});

const tex = () => new THREE.Texture();
const meshOf = (m) => new THREE.Mesh(new THREE.BoxGeometry(), m);

test('simplifyMaterials: physical becomes standard, normal/AO maps go, emissive stays', () => {
  const map = tex();
  const rough = tex();
  const glow = tex();
  const phys = new THREE.MeshPhysicalMaterial({
    map, roughnessMap: rough, metalnessMap: rough, normalMap: tex(), aoMap: tex(), emissiveMap: glow,
    emissive: new THREE.Color(1, 1, 1), roughness: 0.4, metalness: 0.2, side: THREE.DoubleSide, specularIntensity: 0.5,
  });
  const root = new THREE.Group();
  const mesh = meshOf(phys);
  root.add(mesh);
  simplifyMaterials(root);
  const m = mesh.material;
  eq(m.isMeshPhysicalMaterial, undefined);
  eq(m.isMeshStandardMaterial, true);
  eq([m.normalMap, m.aoMap], [null, null]);
  eq([m.emissiveMap === glow, m.emissive.getHex()], [true, 0xffffff]); // lit windows
  // what the look depends on stays
  eq([m.map === map, m.roughnessMap === rough, m.metalnessMap === rough], [true, true, true]);
  eq([m.roughness, m.metalness, m.side], [0.4, 0.2, THREE.DoubleSide]);
});

test('simplifyMaterials: an emissive color without an emissive map is kept', () => {
  const standard = new THREE.MeshStandardMaterial({ emissive: new THREE.Color(0.2, 0.1, 0), normalMap: tex() });
  const mesh = meshOf(standard);
  simplifyMaterials(mesh);
  eq(mesh.material.normalMap, null);
  eq(mesh.material.emissive.getHex(), new THREE.Color(0.2, 0.1, 0).getHex());
});

test('simplifyMaterials: transparent effect materials keep every map', () => {
  const emissiveMap = tex();
  const fx = new THREE.MeshStandardMaterial({ transparent: true, emissiveMap, emissive: new THREE.Color(1, 1, 1), normalMap: tex() });
  const mesh = meshOf(fx);
  simplifyMaterials(mesh);
  eq([mesh.material.emissiveMap === emissiveMap, mesh.material.normalMap !== null], [true, true]);
  eq(mesh.material.emissive.getHex(), 0xffffff);
});

test('simplifyMaterials: meshes that shared a material still share one (merges rely on it)', () => {
  const shared = new THREE.MeshPhysicalMaterial({ normalMap: tex() });
  const root = new THREE.Group();
  const a = meshOf(shared);
  const b = meshOf(shared);
  root.add(a, b);
  simplifyMaterials(root);
  eq(a.material === b.material, true);
  eq(a.material !== shared, true);
});

test('simplifyMaterials: material arrays are handled', () => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), [
    new THREE.MeshPhysicalMaterial({ aoMap: tex() }), new THREE.MeshStandardMaterial({ normalMap: tex() }),
  ]);
  simplifyMaterials(mesh);
  eq(mesh.material.map((m) => [m.isMeshPhysicalMaterial === true, m.aoMap, m.normalMap]), [[false, null, null], [false, null, null]]);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
