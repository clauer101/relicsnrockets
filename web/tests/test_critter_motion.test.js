/**
 * Tests for lib/critter_motion.js — battle_update merging and critter smoothing.
 * These pin the behavior of the battle merging and smoothing helpers.
 * Run with: node tests/test_critter_motion.test.js
 */

import { mergeCritter, advanceRenderProgress, shotFromUpdate } from '../js/lib/critter_motion.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
function near(a, b, eps = 1e-9) { if (Math.abs(a - b) > eps) throw new Error(`Expected ${b}, got ${a}`); }

const NEW = { cid: 1, iid: 'SLAVE', max_health: 10, scale: 0.9, sprite_y_offset: 0.1, sprite_key: 'slave',
  aura_radius: 0, speed: 0.5, path_length: 10, path_progress: 0.2, health: 10 };

test('mergeCritter: first appearance snaps render progress to the server', () => {
  const c = mergeCritter(undefined, NEW, 1000);
  eq([c.iid, c.scale, c._renderProgress, c._anchorMs], ['SLAVE', 0.9, 0.2, 1000]);
});

test('mergeCritter: dynamic update keeps static fields and render progress', () => {
  const first = mergeCritter(undefined, NEW, 1000);
  first._renderProgress = 0.25;
  const c = mergeCritter(first, { cid: 1, path_progress: 0.3, health: 7, slow_remaining_ms: 500, in_aura: true }, 2000);
  eq([c.iid, c.max_health, c.speed, c.path_length, c.health, c.path_progress, c._renderProgress, c.slow_remaining_ms, c.in_aura],
    ['SLAVE', 10, 0.5, 10, 7, 0.3, 0.25, 500, true]);
});

test('mergeCritter: defaults for missing static fields', () => {
  const c = mergeCritter(undefined, { cid: 2, path_progress: 0, health: 1 }, 0);
  eq([c.scale, c.sprite_y_offset, c.sprite_key, c.aura_radius, c.speed, c.path_length, c.burn_remaining_ms, c.in_aura],
    [1.0, 0, '', 0, 0, 1, 0, false]);
});

test('mergeCritter: an update without a field keeps the last value', () => {
  const first = mergeCritter(undefined, { ...NEW, slow_remaining_ms: 500 }, 1000);
  const c = mergeCritter(first, { cid: 1, health: 4 }, 2000);
  eq([c.health, c.path_progress, c.speed, c.slow_remaining_ms, c._anchorMs], [4, 0.2, 0.5, 500, 1000]);
});

test('advanceRenderProgress: computes the position from the last pair and the battle clock', () => {
  const c = mergeCritter(undefined, NEW, 0);
  near(advanceRenderProgress(c, 1000, 1000), 0.25); // 0.5 tiles/s over 10 tiles = 0.05/s
  near(advanceRenderProgress(c, 1000, 2000), 0.3);
});

test('advanceRenderProgress: a slowed critter moves evenly, never backwards', () => {
  const c = mergeCritter(undefined, NEW, 0);
  advanceRenderProgress(c, 1000, 1000);
  const slowed = mergeCritter(c, { cid: 1, path_progress: 0.245, speed: 0.25 }, 1000);
  let last = slowed._renderProgress;
  for (let t = 1016; t <= 3000; t += 16) {
    const p = advanceRenderProgress(slowed, 16, t);
    if (p < last) throw new Error(`moved backwards at ${t}`);
    last = p;
  }
  near(last, 0.295, 1e-3);
});

test('advanceRenderProgress: jumps when far off', () => {
  const c = mergeCritter(undefined, NEW, 0);
  c._renderProgress = 0.9;
  near(advanceRenderProgress(c, 16, 0), 0.2);
});

test('advanceRenderProgress: a paused clock stands still', () => {
  const c = mergeCritter(undefined, NEW, 0);
  near(advanceRenderProgress(c, 0, 0), 0.2);
  near(advanceRenderProgress(c, 0, 0), 0.2);
});

test('shotFromUpdate: visuals from the tower', () => {
  const tower = { sid: 4, q: 2, r: -1, shot_type: 2, shot_sprite: 'assets/sprites/hud/fireball.webp', shot_sprite_scale: 1.5, projectile_y_offset: 0.3 };
  eq(shotFromUpdate({ source_sid: 4, target_cid: 9, flight_ms: 400 }, tower), {
    source_sid: 4, target_cid: 9, shot_type: 2, shot_sprite: 'assets/sprites/hud/fireball.webp', shot_sprite_scale: 1.5,
    flight_ms: 400, origin_q: 2, origin_r: -1, projectile_y_offset: 0.3,
    shot: '', shot_scale: 1, shot_arc: null,
  });
});

test('shotFromUpdate: per-shot fields (old replays) win over the tower', () => {
  const s = shotFromUpdate({ source_sid: 1, target_cid: 2, flight_ms: 0, shot_type: 1, origin_q: 7, origin_r: 8 }, { q: 0, r: 0, shot_type: 0 });
  eq([s.shot_type, s.origin_q, s.origin_r, s.shot_sprite_scale], [1, 7, 8, 1.0]);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
