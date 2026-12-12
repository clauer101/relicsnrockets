/**
 * Tests for lib/critter_motion.js — battle_update merging and critter smoothing.
 * These pin the behavior the classic hex map had before the helpers were extracted.
 * Run with: node tests/test_critter_motion.test.js
 */

import { mergeCritter, advanceRenderProgress, shotFromUpdate, shotKey } from '../js/lib/critter_motion.js';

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
  eq([c.iid, c.scale, c._renderProgress, c._progressTs], ['SLAVE', 0.9, 0.2, 1000]);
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

test('advanceRenderProgress: moves at speed/path_length per second', () => {
  const c = mergeCritter(undefined, { ...NEW, path_progress: 0.5 }, 0);
  c._renderProgress = 0.2;
  near(advanceRenderProgress(c, 1000), 0.25); // 0.5 tiles/s over 10 tiles = 0.05/s
  near(c._renderProgress, 0.25);
});

test('advanceRenderProgress: never runs ahead of the server', () => {
  const c = mergeCritter(undefined, NEW, 0);
  c._renderProgress = 0.19;
  near(advanceRenderProgress(c, 10000), 0.2);
});

test('advanceRenderProgress: playback speed is part of dt', () => {
  const a = mergeCritter(undefined, { ...NEW, path_progress: 1 }, 0);
  const b = mergeCritter(undefined, { ...NEW, path_progress: 1 }, 0);
  a._renderProgress = b._renderProgress = 0;
  near(advanceRenderProgress(a, 100 * 4), advanceRenderProgress(b, 400));
});

test('advanceRenderProgress: snaps without speed info', () => {
  const c = mergeCritter(undefined, { cid: 3, path_progress: 0.7, health: 1 }, 0);
  c._renderProgress = 0.1;
  near(advanceRenderProgress(c, 16), 0.7);
});

test('shotFromUpdate: visuals from the tower, arrived shots are dropped', () => {
  const tower = { sid: 4, q: 2, r: -1, shot_type: 2, shot_sprite: 'assets/sprites/hud/fireball.webp', shot_sprite_scale: 1.5, projectile_y_offset: 0.3 };
  eq(shotFromUpdate({ source_sid: 4, target_cid: 9, path_progress: 0.4 }, tower), {
    source_sid: 4, target_cid: 9, shot_type: 2, shot_sprite: 'assets/sprites/hud/fireball.webp', shot_sprite_scale: 1.5,
    path_progress: 0.4, origin_q: 2, origin_r: -1, projectile_y_offset: 0.3,
    shot: '', shot_scale: 1, shot_arc: null,
  });
  eq(shotFromUpdate({ source_sid: 4, target_cid: 9, path_progress: 1 }, tower), null);
  eq(shotKey({ source_sid: 4, target_cid: 9 }), '4_9');
});

test('shotFromUpdate: per-shot fields (old replays) win over the tower', () => {
  const s = shotFromUpdate({ source_sid: 1, target_cid: 2, path_progress: 0, shot_type: 1, origin_q: 7, origin_r: 8 }, { q: 0, r: 0, shot_type: 0 });
  eq([s.shot_type, s.origin_q, s.origin_r, s.shot_sprite_scale], [1, 7, 8, 1.0]);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
