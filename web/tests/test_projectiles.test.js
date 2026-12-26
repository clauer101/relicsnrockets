/**
 * Projectiles of the 3D world: shot kind → model and explosion, movement between battle_updates, instanced layer.
 * The catalog is a copy of the entries the tests use from python_server/config/shots.yaml.
 * Run with: node tests/test_projectiles.test.js
 */

import * as THREE from 'three';
import {
  projectileFor, newFlight, advanceFlight, flightPoint, flightProgress,
} from '../js/lib/projectiles.js';
import { shotFromUpdate } from '../js/lib/critter_motion.js';
import { upgradeShotEvents } from '../js/lib/replay_shots.js';
import { ShotsLayer } from '../js/world/scene/shots.js';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
function near(a, b, eps = 1e-6) { if (Math.abs(a - b) > eps) throw new Error(`Expected ${b}, got ${a}`); }

const CATALOG = {
  flame: { parts: ['flame'], motion: 'spray' },
  stone: { parts: ['stone'], motion: 'flight', arc: 0.25, tumble: 9 },
  arrow: { parts: ['arrow'], motion: 'flight', arc: 0.12, explosion: { duration_ms: 150, scale: 0.3, color: '#ffe9a0' } },
  bolt: { parts: ['bolt'], motion: 'flight', arc: 0.03 },
  cannonball: { parts: ['cannonball'], motion: 'flight', arc: 0.18, explosion: { duration_ms: 400, scale: 1.6, color: '#ffb347' } },
  bullet: { parts: ['bullet'], motion: 'flight', arc: 0, explosion: { duration_ms: 100, scale: 0.25, color: '#fff2b0' } },
  fireball: { parts: ['fireball', 'fireball_glow'], motion: 'flight', arc: 0.08, roll: 7, pulse: 0.12,
    explosion: { duration_ms: 500, scale: 1.5, color: '#ff6a1a' } },
  steam: { parts: ['steam'], motion: 'flight', arc: 0.05, roll: 2, grow: 2.2 },
  lightning: { parts: ['lightning'], motion: 'beam', explosion: { duration_ms: 200, scale: 0.6, color: '#bfe6ff' } },
  laser: { parts: ['laser'], motion: 'beam' },
  radiowave: { parts: ['radiowave'], motion: 'wave' },
};

await test('projectileFor: the tower names its kind, unknown names fall back to the stone', () => {
  eq(projectileFor({ shot: 'bolt' }, CATALOG).kind, 'bolt');
  eq(projectileFor({ shot: 'nope' }, CATALOG).kind, 'stone');
  eq(projectileFor({}, CATALOG).kind, 'stone');
  eq(projectileFor({ shot: 'bolt' }, {}).spec, null); // catalog not received yet: nothing to draw
});

await test('projectileFor: tower tuning scales and arcs, beams keep their thickness', () => {
  eq(projectileFor({ shot: 'bolt', shot_sprite_scale: 0.5 }, CATALOG).scale, 0.65);
  eq(projectileFor({ shot: 'cannonball', shot_scale: 1.3 }, CATALOG).scale, 1.3);
  eq(projectileFor({ shot: 'cannonball', shot_arc: 0.45 }, CATALOG).arc, 0.45);
  eq(projectileFor({ shot: 'cannonball' }, CATALOG).arc, 0.18);
  eq(projectileFor({ shot: 'laser', shot_sprite_scale: 0.3, shot_scale: 2 }, CATALOG).scale, 1);
});

await test('flightProgress: the catapult holds the stone while its arm swings, then it still arrives on time', () => {
  const f = newFlight({ flight_ms: 1330, iid: 'CATAPULTS' }, 1000);
  advanceFlight(f, 1100);
  eq(flightProgress(f), null);
  advanceFlight(f, 1330);
  near(flightProgress(f), 0);
  advanceFlight(f, 1830);
  near(flightProgress(f), 0.5);
  eq(advanceFlight(f, 2330), false);
  near(flightProgress(f), 1);
});

await test('shotFromUpdate carries the flight time and the tower\'s shot and its tuning', () => {
  const s = shotFromUpdate({ source_sid: 1, target_cid: 2, flight_ms: 420 },
    { iid: 'BOMBARD_TOWER', shot: 'cannonball', shot_scale: 1.3, shot_arc: 0.4, q: 0, r: 0 });
  eq([s.shot, s.shot_scale, s.shot_arc, s.flight_ms], ['cannonball', 1.3, 0.4, 420]);
  eq(shotFromUpdate({ source_sid: 1, target_cid: 2, flight_ms: 0 }).shot, '');
});

await test('flight runs evenly on the frame clock and stands still while paused', () => {
  const f = newFlight({ flight_ms: 1000 }, 0);
  for (const now of [100, 200, 300]) {
    advanceFlight(f, now);
    near(flightProgress(f), now / 1000);
  }
  advanceFlight(f, 5000, 0); // paused
  near(flightProgress(f), 0.3);
  advanceFlight(f, 5100, 2); // twice as fast
  near(flightProgress(f), 0.5);
  eq(advanceFlight(f, 5600), false);
});

await test('a shot that arrived before its update still flies; a beam stays visible', () => {
  const f = newFlight({ flight_ms: 0 }, 0);
  eq(advanceFlight(f, 100), true);
  near(flightProgress(f), 0.5);
  eq(advanceFlight(f, 230), false);
  const beam = newFlight({ flight_ms: 0 }, 0);
  eq(advanceFlight(beam, 300, 1, 500), true);
  eq(advanceFlight(beam, 600, 1, 500), false);
});

await test('old replays: a shot listed in every update becomes one shot with its flight time', () => {
  const s = (p, extra = {}) => ({ source_sid: 1, target_cid: 2, path_progress: p, ...extra });
  const events = [
    { t: 100, type: 'battle_update', shots: [s(0.2)] },
    { t: 200, type: 'battle_update', shots: [s(0.6)] },
    { t: 300, type: 'battle_update', shots: [s(0.1)] }, // the next shot of this pair
    { t: 400, type: 'battle_update', shots: [s(0.99, { instant: true })] },
  ];
  eq(upgradeShotEvents(events).map((e) => e.shots.map((x) => x.flight_ms)), [[200], [], [100], [0]]);
  const current = [{ t: 0, type: 'battle_update', shots: [{ source_sid: 1, target_cid: 2, flight_ms: 70 }] }];
  eq(upgradeShotEvents(current)[0].shots[0].flight_ms, 70);
});

await test('flightPoint: ends on origin and target, apex in the middle', () => {
  const o = { x: 0, y: 1, z: 0 }, t = { x: 2, y: 0, z: 0 };
  eq(flightPoint(o, t, 0, 0.5, {}), o);
  eq(flightPoint(o, t, 1, 0.5, {}), t);
  eq(flightPoint(o, t, 0.5, 0.5, {}), { x: 1, y: 1, z: 0 });
});

// ── Layer with stand-ins for the GLB and the other layers ────

function fakeGlb() {
  const root = new THREE.Group();
  for (const name of new Set(Object.values(CATALOG).flatMap((k) => k.parts))) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial());
    mesh.name = name;
    mesh.material.name = 'solid';
    mesh.scale.setScalar(2); // node transform of the quantized file
    root.add(mesh);
  }
  return root;
}

function setup() {
  const scene = new THREE.Scene();
  const battle = { playbackSpeed: 1, shotCatalog: CATALOG };
  const targets = new Map([[5, new THREE.Vector3(3, 0.5, 0)]]);
  const layer = new ShotsLayer({ scene }, battle,
    { centerOf: (cid) => targets.get(cid)?.clone() ?? null },
    { projectileOrigin: () => new THREE.Vector3(0, 1, 0) },
    { load: async () => fakeGlb() });
  const batch = (name) => scene.children.find((c) => c.name === `shot:${name}`);
  return { scene, battle, targets, layer, batch };
}

const shot = (kind, extra = {}) => ({
  source_sid: 1, target_cid: 5, flight_ms: 1000, origin_q: 0, origin_r: 0, shot: kind, shot_scale: 1, shot_sprite_scale: 1, ...extra,
});

await test('layer: one instanced mesh per part, node transform baked into the geometry', async () => {
  const { battle, layer, batch } = setup();
  await layer.ready;
  layer.add([shot('fireball')], 0);
  layer.update(0);
  eq([batch('fireball').count, batch('fireball_glow').count, batch('arrow').count], [1, 1, 0]);
  batch('fireball').geometry.computeBoundingBox();
  near(batch('fireball').geometry.boundingBox.max.x, 0.1);
});

await test('layer: beam spans tower to target, wave draws several coloured arcs', async () => {
  const { battle, layer, batch } = setup();
  await layer.ready;
  layer.add([shot('laser')], 0);
  layer.update(0);
  const m = new THREE.Matrix4();
  batch('laser').getMatrixAt(0, m);
  const end = new THREE.Vector3(0, 0, 1).applyMatrix4(m);
  near(end.distanceTo(new THREE.Vector3(3, 0.5, 0)), 0, 1e-4);
  layer.clear();
  layer.add([shot('radiowave')], 10);
  layer.update(610);
  eq(batch('radiowave').count > 1, true);
  eq(!!batch('radiowave').instanceColor, true);
});

await test('layer: a flame thrower sprays two churning cones from the tower, width from shot_scale', async () => {
  const { battle, layer, batch } = setup();
  await layer.ready;
  layer.add([shot('flame', { shot_scale: 1.3 })], 0);
  layer.update(0);
  layer.update(200);
  eq(batch('flame').count, 2);
  const m = new THREE.Matrix4();
  batch('flame').getMatrixAt(0, m);
  near(new THREE.Vector3().setFromMatrixPosition(m).y, 1);
  const width = new THREE.Vector3().setFromMatrixScale(m).x;
  eq(width > 1.1 && width < 1.5, true);
});

await test('layer: a shot that killed its target still flies to where it stood', async () => {
  const { battle, targets, layer, batch } = setup();
  await layer.ready;
  layer.add([shot('bullet', { flight_ms: 0, shot_type: 3 })], 0);
  targets.delete(5);
  layer.update(100);
  eq([batch('bullet').count, layer._flights.size], [1, 1]);
  layer.update(500); // arrived: the burst of the bullet starts (100 ms)
  eq([batch('bullet').count, layer.count], [0, 1]);
  layer.update(700);
  eq([batch('bullet').count, layer.count], [0, 0]);
});

await test('layer: an arriving shot bursts at its target, the burst fades out', async () => {
  const { scene, battle, layer } = setup();
  await layer.ready;
  const boom = scene.children.find((c) => c.name === 'shot:explosion');
  layer.add([shot('fireball', { flight_ms: 0, shot_type: 3 })], 0);
  layer.update(100); // the instant flight (220 ms) is still on its way
  eq([layer._booms.length, boom.count], [0, 0]);
  layer.update(300); // arrived: burst
  eq([layer._booms.length, boom.count, boom.visible], [1, 1, true]);
  near(layer._booms[0].origin.distanceTo(new THREE.Vector3(3, 0.5, 0)), 0, 1e-6);
  layer.update(900); // 500 ms burst is over
  eq([layer._booms.length, boom.count, layer.count], [0, 0, 0]);
});

await test('layer: only splash towers explode', async () => {
  const { battle, layer } = setup();
  await layer.ready;
  layer.add([shot('cannonball', { flight_ms: 0, shot_type: 0 })], 0);
  layer.update(300);
  eq([layer._booms.length, layer.count], [0, 0]);
});

await test('layer: a kind without explosion or a beam with one burst the right way', async () => {
  const { battle, layer } = setup();
  await layer.ready;
  layer.add([shot('steam', { flight_ms: 0, shot_type: 3 })], 0);
  layer.update(300);
  eq(layer._booms.length, 0); // steam has no explosion
  layer.add([shot('lightning', { flight_ms: 0, source_sid: 2, shot_type: 3 })], 400);
  layer.update(700);
  eq(layer._booms.length, 1); // lightning does, after its beam
});

await test('layer: batches grow past their first capacity', async () => {
  const { battle, layer, batch } = setup();
  await layer.ready;
  layer.add(Array.from({ length: 40 }, (_, sid) => shot('arrow', { source_sid: sid })), 0);
  layer.update(0);
  eq(batch('arrow').count, 40);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
