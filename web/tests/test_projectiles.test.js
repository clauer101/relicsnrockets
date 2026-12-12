/**
 * Projectiles of the 3D world: tower → model, movement between battle_updates, instanced layer.
 * Run with: node tests/test_projectiles.test.js
 */

import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  KINDS, TOWER_PROJECTILES, projectileFor, newFlight, sameShot, feedFlight, endFlight, advanceFlight, flightPoint,
} from '../js/lib/projectiles.js';
import { shotFromUpdate } from '../js/lib/critter_motion.js';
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

await test('every shooting tower of structures.yaml has a projectile', () => {
  const yaml = readFileSync(new URL('../../python_server/config/structures.yaml', import.meta.url), 'utf-8');
  const blocks = yaml.split(/^(?=[A-Z0-9_]+:)/m).filter((b) => /^\s+shot_sprite:/m.test(b));
  const missing = blocks.map((b) => b.split(':')[0]).filter((iid) => !TOWER_PROJECTILES[iid]);
  eq(missing, []);
  for (const { kind } of Object.values(TOWER_PROJECTILES)) if (!KINDS[kind]) throw new Error(`unknown kind ${kind}`);
});

await test('projectileFor: tower type first, sprite for unknown towers, beams keep their thickness', () => {
  eq(projectileFor({ iid: 'CROSSBOW_TOWER', shot_sprite_scale: 0.5 }).scale, 0.65);
  eq(projectileFor({ iid: 'LASER_TOWER', shot_sprite_scale: 0.3 }), { kind: 'laser', scale: 1, arc: 0 });
  eq(projectileFor({ shot_sprite: 'assets/sprites/hud/radio.webp' }).kind, 'radiowave');
  eq(projectileFor({}).kind, 'stone');
});

await test('shotFromUpdate carries tower type and the instant mark', () => {
  const s = shotFromUpdate({ source_sid: 1, target_cid: 2, path_progress: 0.99, instant: true }, { iid: 'MG_TOWER', q: 0, r: 0 });
  eq([s.iid, s.instant], ['MG_TOWER', true]);
});

await test('flight moves on between updates and takes its speed from them', () => {
  const f = newFlight({ path_progress: 0.1 }, 1000);
  advanceFlight(f, 1100);
  if (!(f.shown > 0.1)) throw new Error('stands still');
  eq(sameShot(f, { path_progress: 0.35 }), true);
  feedFlight(f, { path_progress: 0.35 }, 1250);
  near(f.rate, 0.001);
  advanceFlight(f, 1350);
  near(f.shown, 0.45);
  advanceFlight(f, 5000); // no more updates (paused): does not run away
  near(f.shown, 0.65);
  eq(sameShot(f, { path_progress: 0.05 }), false); // next shot of the same tower at the same target
});

await test('a dropped shot still arrives, an instant shot plays once', () => {
  const f = newFlight({ path_progress: 0.5 }, 0);
  endFlight(f);
  eq(advanceFlight(f, 100), true);
  eq(advanceFlight(f, 600), false);
  const i = newFlight({ path_progress: 0.99, instant: true }, 0);
  eq(advanceFlight(i, 110), true);
  near(i.shown, 0.5);
  eq(advanceFlight(i, 230), false);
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
  for (const name of new Set(Object.values(KINDS).flatMap((k) => k.parts))) {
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
  const battle = { shots: new Map(), playbackSpeed: 1 };
  const targets = new Map([[5, new THREE.Vector3(3, 0.5, 0)]]);
  const layer = new ShotsLayer({ scene }, battle,
    { centerOf: (cid) => targets.get(cid)?.clone() ?? null },
    { projectileOrigin: () => new THREE.Vector3(0, 1, 0) },
    { load: async () => fakeGlb() });
  const batch = (name) => scene.children.find((c) => c.name === `shot:${name}`);
  return { scene, battle, targets, layer, batch };
}

const shot = (iid, extra = {}) => ({ source_sid: 1, target_cid: 5, path_progress: 0.3, origin_q: 0, origin_r: 0, iid, ...extra });

await test('layer: one instanced mesh per part, node transform baked into the geometry', async () => {
  const { battle, layer, batch } = setup();
  await layer.ready;
  battle.shots.set('1_5', shot('FIRE_TOWER'));
  layer.update(0);
  eq([batch('fireball').count, batch('fireball_glow').count, batch('arrow').count], [1, 1, 0]);
  batch('fireball').geometry.computeBoundingBox();
  near(batch('fireball').geometry.boundingBox.max.x, 0.1);
});

await test('layer: beam spans tower to target, wave draws several coloured arcs', async () => {
  const { battle, layer, batch } = setup();
  await layer.ready;
  battle.shots.set('1_5', shot('LASER_TOWER'));
  layer.update(0);
  const m = new THREE.Matrix4();
  batch('laser').getMatrixAt(0, m);
  const end = new THREE.Vector3(0, 0, 1).applyMatrix4(m);
  near(end.distanceTo(new THREE.Vector3(3, 0.5, 0)), 0, 1e-4);
  layer.clear();
  battle.shots.set('1_5', shot('RADAR_TOWER', { path_progress: 0.6 }));
  layer.update(10);
  eq(batch('radiowave').count > 1, true);
  eq(!!batch('radiowave').instanceColor, true);
});

await test('layer: a shot that killed its target still flies to where it stood', async () => {
  const { battle, targets, layer, batch } = setup();
  await layer.ready;
  battle.shots.set('1_5', shot('MG_TOWER', { instant: true, path_progress: 0.99 }));
  layer.sync(0);
  targets.delete(5);
  battle.shots.clear();
  layer.update(100);
  eq([batch('bullet').count, layer.count], [1, 1]);
  layer.update(500);
  eq([batch('bullet').count, layer.count], [0, 0]);
});

await test('layer: batches grow past their first capacity', async () => {
  const { battle, layer, batch } = setup();
  await layer.ready;
  for (let sid = 0; sid < 40; sid++) battle.shots.set(`${sid}_5`, shot('ARROW_TOWER', { source_sid: sid }));
  layer.update(0);
  eq(batch('arrow').count, 40);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
