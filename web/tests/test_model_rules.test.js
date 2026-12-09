/**
 * Tests for js/world/scene/model_rules.js — GLB normalization and clip roles
 * Run with: node tests/test_model_rules.test.js
 */

import {
  normalizeTransform, classifyClips, modelUrl, baseModel, isGroundPlateMaterial, TILE_RADIUS, PORTAL_HALF_WIDTH, TOWER_FOOTPRINT, CRITTER_HEIGHT, VEHICLE_LENGTH, BUILDING_MARGIN,
} from '../js/world/scene/model_rules.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function near(a, b, eps = 1e-9) { if (Math.abs(a - b) > eps) throw new Error(`Expected ${b}, got ${a}`); }
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

// ── Towers ───────────────────────────────────────────────────────────────────

const tower = { min: [-1.2, -0.05, -1.14], max: [1.2, 5.25, 1.14] }; // arrow_tower

test('tower: widest extent from origin fits the footprint', () => {
  near(normalizeTransform('structure', tower).scale, TOWER_FOOTPRINT / 1.2);
});
test('tower: origin stays at the hex center, bottom lifted to the tile surface', () => {
  const t = normalizeTransform('structure', tower);
  near(t.offset[0], 0);
  near(t.offset[2], 0);
  near(t.offset[1], 0.05 * t.scale);
});
test('tower: protruding barrel counts toward the footprint', () => {
  const t = normalizeTransform('structure', { min: [-1, 0, -1], max: [1.52, 3.43, 1] });
  near(t.scale, TOWER_FOOTPRINT / 1.52);
});

// ── Critters ─────────────────────────────────────────────────────────────────

test('critter: infantry scaled to the target height', () => {
  const t = normalizeTransform('critter', { min: [-1.14, -0.08, -0.99], max: [1.14, 2.87, 0.99] });
  near(t.scale, CRITTER_HEIGHT / 2.95);
});
test('critter: vehicle scaled to the target length and centered', () => {
  const box = { min: [-1.6, -0.81, -1.59], max: [1.59, 4.25, 6.49] }; // cart
  const t = normalizeTransform('critter', box);
  near(t.scale, VEHICLE_LENGTH / 8.08);
  near(t.offset[2], -((-1.59 + 6.49) / 2) * t.scale);
});

// ── Overrides ────────────────────────────────────────────────────────────────

test('override: scale multiplies, yaw in degrees, hover lifts', () => {
  const base = normalizeTransform('critter', { min: [-1, 0, -1], max: [1, 2, 1] });
  const t = normalizeTransform('critter', { min: [-1, 0, -1], max: [1, 2, 1] },
    { scale: 2, yaw_offset: 90, hover_height: 0.8, y_offset: 0.1 });
  near(t.scale, base.scale * 2);
  near(t.yaw, Math.PI / 2);
  near(t.hover, 0.8);
  near(t.offset[1], 0.9);
});

// ── Clip roles ───────────────────────────────────────────────────────────────

test('clips: critter walks with its first clip', () => {
  eq(classifyClips('critter', ['Walking_B']), { walk: 'Walking_B', aim: null, fire: [], ambient: [] });
});
test('clips: tower roles from names', () => {
  const c = classifyClips('structure', [
    'boiling_oil_flag_wave', 'boiling_oil_hang_fire0_flicker', 'boiling_oil_turret_rotate', 'boiling_oil_pour',
  ]);
  eq(c.aim, 'boiling_oil_turret_rotate');
  eq(c.fire, ['boiling_oil_pour']);
  eq(c.ambient, ['boiling_oil_flag_wave', 'boiling_oil_hang_fire0_flicker']);
});
test('clips: numbered duplicate fire clips are fire clips', () => {
  eq(classifyClips('structure', ['x_turret_rotate', 'x_bow_shoot.003', 'x_spin1']).fire, ['x_bow_shoot.003', 'x_spin1']);
});
test('clips: override wins', () => {
  eq(classifyClips('structure', ['a', 'b'], { aim: 'a', fire: ['b'] }), { walk: null, aim: 'a', fire: ['b'], ambient: [] });
});

// ── Variants ─────────────────────────────────────────────────────────────────

test('modelUrl: logical model id → per-quality file URL', () => {
  eq(modelUrl('assets/3d/structures/basic_tower.glb', 'hi'), '/assets/3d_high/towers/basic_tower.glb');
  eq(modelUrl('assets/3d/critters/mech_warrior.glb', 'hi'), '/assets/3d_high/critters/mech_warrior.glb');
  eq(modelUrl('assets/3d/structures/basic_tower.glb', 'far'), '/assets/3d_far/towers/basic_tower.glb');
  eq(modelUrl('assets/3d/critters/knight.glb', 'far'), '/assets/3d_far/critters/knight.glb');
});

test('castle bases: footprint fits one tile, every clip ambient', () => {
  eq(modelUrl(baseModel('medieval'), 'hi'), '/assets/3d_high/bases/medieval.glb');
  eq(normalizeTransform('base', { min: [-3, -1, -2.6], max: [3, 5, 2.6] }).scale, TILE_RADIUS / 3);
  eq(classifyClips('base', ['a_spin', 'b_flicker']), { walk: null, aim: null, fire: [], ambient: ['a_spin', 'b_flicker'] });
});

test('portal: width fits the tile, clips ambient', () => {
  eq(normalizeTransform('portal', { min: [-1.25, 0, -0.65], max: [1.25, 2.4, 0.65] }).scale, PORTAL_HALF_WIDTH / 1.25);
  eq(classifyClips('portal', ['spin']).ambient, ['spin']);
});

test('building: fitted into the footprint box, centered, bottom on the tile surface', () => {
  const box = { min: [1, 2, -3], max: [5, 6, 1] }; // 4 wide, 4 high, 4 deep, off-center
  const t = normalizeTransform('building', box, { fit: { width: 2, depth: 8 } });
  near(t.scale, 0.5); // the width is the limit
  near(t.offset[0], -1.5);
  near(t.offset[1], -1);
  near(t.offset[2], 0.5);
  eq(t.hover, 0);
});
test('building: without a fit it fills a single tile', () => {
  near(normalizeTransform('building', { min: [-1, 0, -1], max: [1, 1, 1] }).scale, BUILDING_MARGIN);
});
test('ground plate material: M_<model>_ground_<era> only, not other names containing "ground"', () => {
  eq(isGroundPlateMaterial('M_main_house_ground_stone'), true);
  eq(isGroundPlateMaterial('M_forge_ground_iron'), true);
  eq(isGroundPlateMaterial('M_parade_ground_atlas'), false);
  eq(isGroundPlateMaterial('M_parade_ground_flame_fx'), false);
  eq(isGroundPlateMaterial('M_main_house_atlas'), false);
  eq(isGroundPlateMaterial(''), false);
  eq(isGroundPlateMaterial(undefined), false);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
