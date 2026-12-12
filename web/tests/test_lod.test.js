/**
 * Tests for js/world/scene/lod.js — the zoom view and the zoom-dependent ambient effects
 * Run with: node tests/test_lod.test.js
 */

import * as THREE from 'three';
import { LodView, nextLevel, projectedPixels } from '../js/world/scene/lod.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
function near(a, b, eps = 1e-6) { if (Math.abs(a - b) > eps) throw new Error(`Expected ${b}, got ${a}`); }

test('projectedPixels: size · height / (2 tan(fov/2) · distance)', () => {
  // fov 90°: tan(45°) = 1, so a unit at distance 1 fills half the buffer height
  near(projectedPixels(1, 1, 800, 90), 400);
  near(projectedPixels(1, 2, 800, 90), 200);
  near(projectedPixels(0.9, 18, 800, 40), (0.9 * 800) / (2 * Math.tan(THREE.MathUtils.degToRad(20)) * 18));
});

test('nextLevel: hysteresis between enter and leave', () => {
  eq(nextLevel(false, 100, 110, 90), false);
  eq(nextLevel(false, 110, 110, 90), true);
  eq(nextLevel(true, 100, 110, 90), true); // stays on down to `leave`
  eq(nextLevel(true, 89, 110, 90), false);
});

function makeView(opts) {
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 300);
  camera.position.set(0, 20, 10);
  camera.lookAt(0, 0, 0);
  const renderer = { domElement: { height: 800 } };
  const view = new LodView(camera, renderer, opts);
  view.prepare();
  return { camera, renderer, view };
}

test('wantsEffects: without a target the effects are always on', () => {
  eq(makeView().view.wantsEffects(false), true);
});

test('wantsEffects: follows the zoom with hysteresis (on at `on` px, off below `off` px)', () => {
  const origin = new THREE.Vector3(0, 0, 0);
  const { camera } = makeView();
  const px = projectedPixels(1.5, camera.position.distanceTo(origin), 800, 40); // the reference unit at this zoom
  const between = makeView({ target: () => origin, effects: { on: px * 1.1, off: px * 0.9 } }).view;
  eq(between.wantsEffects(false), false); // below `on`: stays off
  eq(between.wantsEffects(true), true); // between `off` and `on`: stays on
  const low = makeView({ target: () => origin, effects: { on: px * 1.1, off: px * 1.05 } }).view;
  eq(low.wantsEffects(true), false); // below `off`: turns off
});

test('prepare: changed only when camera or viewport moved', () => {
  const { camera, renderer, view } = makeView();
  eq(view.changed, true);
  view.prepare();
  eq(view.changed, false);
  camera.position.x += 1;
  view.prepare();
  eq(view.changed, true);
  view.prepare();
  eq(view.changed, false);
  renderer.domElement.height = 400;
  view.prepare();
  eq(view.changed, true);
  eq(view.bufferHeight, 400);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
