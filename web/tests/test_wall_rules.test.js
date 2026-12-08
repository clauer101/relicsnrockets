/**
 * Tests for js/world/rules/wall_rules.js and empireOutline()
 * Run with: node tests/test_wall_rules.test.js
 */

import { isWall, currentWall, wallPieces, wallPiecesFor } from '../js/world/rules/wall_rules.js';
import { empireOutline } from '../js/lib/fog_geometry.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const catalog = {
  EARTH_WALL: { placement: 'border' },
  PALISADE: { placement: 'border', builds_on: ['EARTH_WALL'] },
  CITY_WALLS: { placement: 'border', builds_on: ['PALISADE'] },
  HOUSE: { placement: 'tile' },
};

test('isWall: only border placement', () => {
  eq([isWall(catalog.EARTH_WALL), isWall(catalog.HOUSE), isWall(undefined)], [true, false, false]);
});

test('currentWall: highest completed level wins, predecessors are replaced', () => {
  eq(currentWall({ buildings: { EARTH_WALL: 0, PALISADE: 0, HOUSE: 0 } }, catalog), { iid: 'PALISADE', underConstruction: false });
});

test('currentWall: a level under construction replaces the completed one', () => {
  eq(currentWall({ buildings: { EARTH_WALL: 0, PALISADE: 40 } }, catalog), { iid: 'PALISADE', underConstruction: true });
});

test('currentWall: the first wall is shown while it is built; none before', () => {
  eq(currentWall({ buildings: { EARTH_WALL: 10 } }, catalog), { iid: 'EARTH_WALL', underConstruction: true });
  eq(currentWall({ buildings: { HOUSE: 0 } }, catalog), null);
  eq(currentWall(null, catalog), null);
});

test('empireOutline: a single tile has six edges, two joined tiles ten, void tiles are not own', () => {
  eq(empireOutline(new Map([['0,0', { type: 'empty' }]])).length, 6);
  eq(empireOutline(new Map([['0,0', { type: 'empty' }], ['1,0', { type: 'path' }]])).length, 10);
  eq(empireOutline(new Map([['0,0', { type: 'empty' }], ['1,0', { type: 'void' }]])).length, 6);
});

const cells = (list) => new Map(list.map(([q, r]) => [`${q},${r}`, { type: 'empty' }]));

test('wallPieces: a single tile has six convex pieces facing outward, none needs clipping', () => {
  const pieces = wallPieces(empireOutline(cells([[0, 0]])));
  eq(pieces.length, 6);
  eq(pieces.every((p) => p.minus === 'convex' && p.plus === 'convex' && !p.clip), true);
  eq(new Set(pieces.map((p) => p.yaw.toFixed(3))).size, 6);
});

test('wallPieces: a piece is clipped as soon as one end is concave', () => {
  const pieces = wallPieces(empireOutline(cells([[0, 0], [1, 0], [2, 0], [1, -1], [0, 1], [1, 1]])));
  eq(pieces.every((p) => p.clip === (p.minus === 'concave' || p.plus === 'concave')), true);
  eq(pieces.some((p) => p.clip), true);
});

test('wallPieces: every outline corner of a closed outline is convex or concave, never straight', () => {
  const pieces = wallPieces(empireOutline(cells([[0, 0], [1, 0], [2, 0], [1, -1], [0, 1], [1, 1]])));
  eq(pieces.flatMap((p) => [p.minus, p.plus]).includes('straight'), false);
});

test('wallPieces: neighbors agree on the corner they share (convex for one is convex for the other)', () => {
  const pieces = wallPieces(empireOutline(cells([[0, 0], [1, 0], [2, 0], [1, -1], [0, 1], [1, 1]])));
  const convex = pieces.flatMap((p) => [p.minus, p.plus]).filter((x) => x === 'convex').length;
  const concave = pieces.flatMap((p) => [p.minus, p.plus]).filter((x) => x === 'concave').length;
  eq(convex % 2 + concave % 2, 0);
  eq(convex - concave, 12); // a closed hex outline turns 360°: six more convex than concave corners, counted from both sides
});

test('wallPiecesFor: no wall on the spawnpoint tile, the others stay', () => {
  const tiles = cells([[0, 0], [1, 0]]);
  tiles.set('1,0', { type: 'spawnpoint' });
  const pieces = wallPiecesFor(tiles);
  eq(pieces.length, 5);
  eq(pieces.some((p) => p.key === '1,0'), false);
  eq(wallPiecesFor(cells([[0, 0], [1, 0]])).length, 10);
});

test('wallPiecesFor: pieces next to the opening are open there and never clipped', () => {
  const tiles = cells([[0, 0], [1, 0], [2, 0], [1, -1], [0, 1], [1, 1]]);
  tiles.set('1,0', { type: 'spawnpoint' });
  const pieces = wallPiecesFor(tiles);
  const open = pieces.filter((p) => p.minus === 'open' || p.plus === 'open');
  eq(open.length > 0, true);
  eq(open.every((p) => !p.clip), true);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
