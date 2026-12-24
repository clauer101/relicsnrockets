/**
 * Tests for js/lib/fog_geometry.js — vision rings, border edges, path clipping
 * Run with: node tests/test_fog_geometry.test.js
 */

import {
  visionRings, ownerOf, borderEdges, clipPaths, edgeCorner, parseNeighborTiles, enemyStructures,
} from '../js/lib/fog_geometry.js';
import { hexKey, parseKey, hexNeighbors, hexToPixel, hexCorners, hexDistance } from '../js/lib/hex.js';
import { voidNeighborKeys } from '../js/lib/map_tiles.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
function ok(cond, msg) { if (!cond) throw new Error(msg); }

/** Own map: one tile at the origin plus its void ring (as both clients build it). */
function ownMap(keys = ['0,0']) {
  const tiles = new Map(keys.map((k) => [k, { type: 'empty' }]));
  for (const k of voidNeighborKeys(tiles)) tiles.set(k, { type: 'void' });
  return tiles;
}
const dist0 = (key) => hexDistance({ q: 0, r: 0 }, parseKey(key));

// ── edgeCorner ───────────────────────────────────────────────────────────────

test('edgeCorner: the edge faces neighbor i (midpoint points at its center)', () => {
  const corners = hexCorners(0, 0, 1);
  hexNeighbors(0, 0).forEach((n, i) => {
    const j = edgeCorner(i);
    const mid = { x: (corners[j].x + corners[(j + 1) % 6].x) / 2, y: (corners[j].y + corners[(j + 1) % 6].y) / 2 };
    const c = hexToPixel(n.q, n.r, 1);
    ok(Math.abs(mid.x * 2 - c.x) < 1e-9 && Math.abs(mid.y * 2 - c.y) < 1e-9, `neighbor ${i} not faced by edge ${j}`);
  });
});

// ── visionRings ──────────────────────────────────────────────────────────────

test('visionRings: radius 1 — no clear hexes, fog ring just outside the void ring', () => {
  const { inner, ring } = visionRings(ownMap(), 1);
  eq(inner.size, 0);
  eq(ring.size, 12);
  ok([...ring].every((k) => dist0(k) === 2), 'ring must be at distance 2');
});
test('visionRings: radius 3 — two clear rings, then the fog ring', () => {
  const { inner, ring } = visionRings(ownMap(), 3);
  eq(inner.size, 12 + 18);
  ok([...inner].every((k) => dist0(k) === 2 || dist0(k) === 3), 'inner at distance 2..3');
  ok([...ring].every((k) => dist0(k) === 4), 'ring at distance 4');
  eq(ring.size, 24);
});
test('visionRings: unbuyable border hexes are clear and the view extends past them', () => {
  const tiles = ownMap();
  const water = [...tiles.keys()].find((k) => tiles.get(k).type === 'void');
  tiles.delete(water);
  const { inner, ring } = visionRings(tiles, 1, [water]);
  const full = visionRings(ownMap(), 1);
  ok(inner.has(water) && !ring.has(water), 'water hex is clear');
  eq([...ring].sort(), [...full.ring].sort());
});

test('visionRings: rings never contain own or void tiles', () => {
  const tiles = ownMap(['0,0', '1,0', '2,0']);
  const { inner, ring } = visionRings(tiles, 2);
  ok([...inner, ...ring].every((k) => !tiles.has(k)), 'overlap with tiles');
  ok([...inner].every((k) => !ring.has(k)), 'inner and ring overlap');
});

// ── ownerOf ──────────────────────────────────────────────────────────────────

test('ownerOf: own, void, enemy, unclaimed', () => {
  const tiles = ownMap();
  const neighbors = parseNeighborTiles([{ q: 3, r: 0, uid: 7 }, { q: 4, r: 0, uid: null }]);
  eq(ownerOf('0,0', tiles, neighbors), 'self');
  eq(ownerOf('1,0', tiles, neighbors), 'none');
  eq(ownerOf('3,0', tiles, neighbors), 'e:7');
  eq(ownerOf('4,0', tiles, neighbors), 'none');
  eq(ownerOf('9,9', tiles, neighbors), 'none');
});

// ── borderEdges ──────────────────────────────────────────────────────────────

test('borderEdges: single tile, radius 1 — all six edges own, nothing else', () => {
  const tiles = ownMap();
  const b = borderEdges(tiles, new Map(), visionRings(tiles, 1));
  eq(b.own.length, 6);
  ok(b.own.every((e) => e.key === '0,0'), 'only the own tile');
  eq(new Set(b.own.map((e) => e.corner)).size, 6);
  eq(b.enemy.length, 0);
  eq(b.ownHexes, ['0,0']);
});
test('borderEdges: adjacent own tiles share no edge', () => {
  const tiles = ownMap(['0,0', '1,0']);
  const b = borderEdges(tiles, new Map(), visionRings(tiles, 1));
  eq(b.own.length, 10);
});
test('borderEdges: radius 3 — the outline follows the visible area, not the fog ring', () => {
  const tiles = ownMap();
  const rings = visionRings(tiles, 3);
  const b = borderEdges(tiles, new Map(), rings);
  // Own tile: 6 edges against void. Outer inner ring (distance 3): edges against the
  // fog ring are skipped, so nothing at all is drawn on the inner hexes.
  eq(b.own.filter((e) => e.key === '0,0').length, 6);
  eq(b.own.filter((e) => e.key !== '0,0').length, 0);
  eq(b.ownHexes.length, 1 + rings.inner.size);
});
test('borderEdges: an enemy cluster gets its own outline; edges to the fog ring are skipped', () => {
  const tiles = ownMap();
  const rings = visionRings(tiles, 3);
  // Two adjacent enemy hexes at distance 2 (inner), next to the void ring.
  const neighbors = parseNeighborTiles([{ q: 2, r: 0, uid: 5 }, { q: 2, r: -1, uid: 5 }]);
  const b = borderEdges(tiles, neighbors, rings);
  eq(b.enemyHexes.sort(), ['2,-1', '2,0']);
  // 2 hexes × 6 edges − 2 for the shared edge = 10; none faces the fog ring (distance 4).
  eq(b.enemy.length, 10);
  ok(b.own.every((e) => !b.enemyHexes.includes(e.key)), 'enemy hexes have no own edges');
});
test('borderEdges: different enemies border each other', () => {
  const tiles = ownMap();
  const neighbors = parseNeighborTiles([{ q: 2, r: 0, uid: 5 }, { q: 2, r: -1, uid: 6 }]);
  const b = borderEdges(tiles, neighbors, visionRings(tiles, 3));
  eq(b.enemy.length, 12);
});

// ── clipPaths ────────────────────────────────────────────────────────────────

test('clipPaths: keeps runs of ≥ 2 visible hexes', () => {
  const visible = new Set(['0,0', '1,0', '3,0', '5,0', '6,0', '7,0']);
  const path = [0, 1, 2, 3, 4, 5, 6, 7].map((q) => ({ q, r: 0 }));
  eq(clipPaths([path], visible).map((s) => s.map((p) => p.q)), [[0, 1], [5, 6, 7]]);
});
test('clipPaths: several paths, fully hidden path yields nothing', () => {
  const visible = new Set([hexKey(0, 0), hexKey(0, 1)]);
  const segs = clipPaths(new Map([[1, [{ q: 0, r: 0 }, { q: 0, r: 1 }]], [2, [{ q: 9, r: 9 }, { q: 9, r: 8 }]]]).values(), visible);
  eq(segs.length, 1);
});

// ── neighbors parsing / enemy structures ─────────────────────────────────────

test('parseNeighborTiles: defaults missing fields to null', () => {
  eq([...parseNeighborTiles([{ q: 1, r: 2 }])], [['1,2', { uid: null, iid: null, tile_type: null }]]);
});
test('enemyStructures: towers, castles and spawnpoints of enemies only', () => {
  const neighbors = parseNeighborTiles([
    { q: 0, r: 0, uid: 1, iid: 'ARROW_TOWER', tile_type: 'ARROW_TOWER' },
    { q: 1, r: 0, uid: 1, iid: 'castle', tile_type: 'castle' },
    { q: 2, r: 0, uid: 1, iid: 'empty', tile_type: 'empty' },
    { q: 3, r: 0, uid: null, iid: null, tile_type: null },
    { q: 4, r: 0, uid: 1, iid: null, tile_type: 'path' },
    { q: 5, r: 0, uid: 1, iid: 'path', tile_type: 'path' },
  ]);
  eq(enemyStructures(neighbors), [{ key: '0,0', iid: 'ARROW_TOWER' }, { key: '1,0', iid: 'castle' }]);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
