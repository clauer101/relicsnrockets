/**
 * Tests for js/world/scene/lod.js — near/far decision of placed models
 * Run with: node tests/test_lod.test.js
 */

import * as THREE from 'three';
import { LodView, lodMode, nextLevel, poseWeights, projectedPixels } from '../js/world/scene/lod.js';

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
  eq(nextLevel(true, 100, 110, 90), true); // stays near down to `leave`
  eq(nextLevel(true, 89, 110, 90), false);
});

test('poseWeights: pose k is target k-1, neighbours blend, the loop wraps', () => {
  const w = new Float32Array(3); // 4 poses
  eq(Array.from(poseWeights(0, 4, w)), [0, 0, 0]); // pose 0 = base mesh
  eq(Array.from(poseWeights(0.25, 4, w)), [1, 0, 0]); // pose 1
  eq(Array.from(poseWeights(0.375, 4, w)), [0.5, 0.5, 0]); // halfway pose 1 -> 2
  eq(Array.from(poseWeights(0.875, 4, w)), [0, 0, 0.5]); // pose 3 -> pose 0: base takes the rest
  eq(Array.from(poseWeights(1.25, 4, w)), [1, 0, 0]); // wraps
  eq(Array.from(poseWeights(-0.75, 4, w)), [1, 0, 0]); // negative phases too
  eq(Array.from(poseWeights(0.5, 1, new Float32Array(0))), []); // a single pose has nothing to blend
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

test('wantsNear: far when small or outside the view, near when big and visible, hysteresis', () => {
  const { camera, view } = makeView();
  const origin = new THREE.Vector3(0, 0, 0);
  const d = camera.position.distanceTo(origin);
  const size = 1;
  const px = projectedPixels(size, d, 800, 40);
  const t = { near: px * 0.95, far: px * 0.8 };
  const v2 = makeView({ tower: t, critter: t });
  eq(v2.view.wantsNear(false, 'tower', size, origin), true); // above `near`
  eq(v2.view.wantsNear(false, 'tower', size * 0.9, origin), false); // below `near`, was far
  eq(v2.view.wantsNear(true, 'tower', size * 0.9, origin), true); // below `near` but above `far`, was near
  eq(v2.view.wantsNear(true, 'tower', size * 0.7, origin), false); // below `far`
  eq(v2.view.wantsNear(true, 'tower', size, new THREE.Vector3(500, 0, 0)), false); // outside the frustum
  eq(view.mode, 'auto');
});

test('modes: near and far force a level', () => {
  const origin = new THREE.Vector3();
  eq(makeView({ mode: 'near' }).view.wantsNear(false, 'critter', 0.001, new THREE.Vector3(900, 0, 0)), true);
  eq(makeView({ mode: 'far' }).view.wantsNear(true, 'critter', 100, origin), false);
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

test('lodMode: ?lod= parameter, default near (switching disabled)', () => {
  eq(lodMode('?lod=near'), 'near');
  eq(lodMode('?x=1&lod=far'), 'far');
  eq(lodMode('?lod=bogus'), 'near');
  eq(lodMode(''), 'near');
  eq(lodMode('?lod=auto'), 'auto');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
