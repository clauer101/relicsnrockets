/**
 * Tests for js/world/rules/placement_rules.js — building placement helpers
 * Run with: node tests/test_placement_rules.test.js
 */

import {
  parseSpots, spotCheck, footprintCells, grabOffset, anchorFromGrab, cellsCenter, placedBuildings, reasonText, usableCells, buildingFit,
} from '../js/world/rules/placement_rules.js';
import { HEX_HALF_X, HEX_HALF_Z } from '../js/world/scene/model_rules.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function near(a, b, eps = 1e-9) { if (Math.abs(a - b) > eps) throw new Error(`Expected ${b}, got ${a}`); }
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const resp = {
  footprint: [[0, 0], [1, 0]],
  current: null,
  anchors: [[2, 1], [3, 1]],
  reasons: { '5,0': 'occupied', '4,0': 'path_blocked' },
};

test('spotCheck: listed anchors are valid, others carry the server reason', () => {
  const spots = parseSpots(resp);
  eq(spotCheck(spots, { q: 2, r: 1 }), { valid: true, reason: null });
  eq(spotCheck(spots, { q: 5, r: 0 }), { valid: false, reason: 'occupied' });
  eq(spotCheck(spots, { q: 4, r: 0 }), { valid: false, reason: 'path_blocked' });
});

test('spotCheck: an anchor the server never listed lies outside the territory', () => {
  eq(spotCheck(parseSpots(resp), { q: 40, r: 40 }), { valid: false, reason: 'outside_territory' });
});

test('parseSpots: predecessors the building is built over', () => {
  eq(parseSpots({ ...resp, on_top_of: ['FIRE_PLACE'], builds_on: ['FIRE_PLACE', 'X'] }).onTopOf, ['FIRE_PLACE']);
  eq(parseSpots({ ...resp, builds_on: ['A'] }).buildsOn, ['A']);
  eq(parseSpots(resp).onTopOf, []);
  eq(reasonText('predecessor_required'), 'Must be built on its predecessor');
});

test('parseSpots: current anchor and default footprint', () => {
  eq(parseSpots({ ...resp, current: [2, 1] }).current, { q: 2, r: 1 });
  eq(parseSpots({ anchors: [] }).footprint, [{ dq: 0, dr: 0 }]);
});

test('footprintCells: offsets relative to the anchor', () => {
  eq(footprintCells({ q: 3, r: 2 }, parseSpots(resp).footprint), [{ q: 3, r: 2 }, { q: 4, r: 2 }]);
});

test('grab: the grabbed footprint tile stays under the pointer', () => {
  const { footprint } = parseSpots(resp);
  const off = grabOffset({ q: 3, r: 2 }, footprint, { q: 4, r: 2 });
  eq(off, { dq: 1, dr: 0 });
  eq(anchorFromGrab({ q: 7, r: 5 }, off), { q: 6, r: 5 });
  eq(grabOffset({ q: 3, r: 2 }, footprint, { q: 9, r: 9 }), null);
});

test('cellsCenter: single tile is its own center, a pair lies in between', () => {
  const single = cellsCenter([{ q: 0, r: 0 }]);
  eq([single.x, single.z], [0, 0]);
  const pair = cellsCenter([{ q: 0, r: 0 }, { q: 1, r: 0 }]);
  eq(pair.x, 0.75);
});

test('placedBuildings: anchor and footprint come from the tiles', () => {
  const tiles = new Map([
    ['0,0', { type: 'castle' }],
    ['3,1', { type: 'building', iid: 'HALL', anchor: true }],
    ['4,1', { type: 'building', iid: 'HALL' }],
    ['3,2', { type: 'building', iid: 'HALL' }],
    ['8,8', { type: 'building', iid: 'BROKEN' }], // no anchor: skipped
  ]);
  const placed = placedBuildings(tiles);
  eq([...placed.keys()], ['HALL']);
  eq(placed.get('HALL'), { anchor: { q: 3, r: 1 }, footprint: [{ dq: 0, dr: 0 }, { dq: 1, dr: 0 }, { dq: 0, dr: 1 }] });
});

test('usableCells: union of the footprints of all valid anchors', () => {
  // anchors (2,1) and (3,1) of a 2-strip share the tile (3,1)
  eq(usableCells(parseSpots(resp)).map(({ q, r }) => `${q},${r}`).sort(), ['2,1', '3,1', '4,1']);
  eq(usableCells(parseSpots({ footprint: [[0, 0]], anchors: [] })), []);
});

test('reasonText: a missing predecessor names the buildings', () => {
  eq(reasonText('predecessor_required', ['Epic Drawings']), 'Build on: Epic Drawings');
  eq(reasonText('predecessor_required'), 'Must be built on its predecessor');
});

test('reasonText: known codes and a fallback', () => {
  eq(reasonText('path_blocked'), 'Path would be blocked');
  eq(reasonText('mystery'), 'Cannot build here');
});

test('buildingFit: a single tile gets the tile size, a strip is wider', () => {
  const single = buildingFit([{ dq: 0, dr: 0 }]);
  near(single.width, 2 * HEX_HALF_X);
  near(single.depth, 2 * HEX_HALF_Z);
  const strip = buildingFit([{ dq: 0, dr: 0 }, { dq: 1, dr: 0 }]);
  if (strip.width <= single.width) throw new Error('strip must be wider than a single tile');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
