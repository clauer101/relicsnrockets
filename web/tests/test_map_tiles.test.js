/**
 * Tests for lib/map_tiles.js — server tile parsing, void ring, serialization
 * Run with: node tests/test_map_tiles.test.js
 */

import { parseServerTiles, voidNeighborKeys, serializeTiles } from '../js/lib/map_tiles.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

// Same shape GET /api/map returns for a fresh empire
const server = { '-43,44': 'empty', '-44,44': 'castle', '-44,45': { type: 'BASIC_TOWER', select: 'last' } };

test('parseServerTiles: strings and objects become tile objects', () => {
  const tiles = parseServerTiles(server);
  eq(tiles.get('-43,44'), { type: 'empty' });
  eq(tiles.get('-44,45'), { type: 'BASIC_TOWER', select: 'last' });
  eq(tiles.size, 3);
});

test('parseServerTiles: missing tiles object gives an empty map', () => {
  eq(parseServerTiles(undefined).size, 0);
});

test('voidNeighborKeys: single tile has 6 void neighbors', () => {
  eq(voidNeighborKeys(new Map([['0,0', { type: 'empty' }]])).sort(),
    ['-1,0', '-1,1', '0,-1', '0,1', '1,-1', '1,0'].sort());
});

test('voidNeighborKeys: no duplicates, existing tiles and void tiles excluded', () => {
  const tiles = new Map([['0,0', { type: 'empty' }], ['1,0', { type: 'castle' }], ['5,5', { type: 'void' }]]);
  const keys = voidNeighborKeys(tiles);
  eq(keys.length, new Set(keys).size);
  eq(keys.includes('0,0') || keys.includes('1,0'), false);
  eq(keys.includes('5,6'), false); // neighbors of void tiles are not void
  eq(keys.length, 8); // two adjacent hexes share 2 neighbors: 6 + 6 - 2 - 2 (each other)
});

test('serializeTiles: void dropped, default select collapsed, custom select kept', () => {
  const tiles = parseServerTiles(server);
  tiles.set('9,9', { type: 'void' });
  tiles.set('1,1', { type: 'BASIC_TOWER', select: 'first' });
  eq(serializeTiles(tiles), {
    '-43,44': 'empty', '-44,44': 'castle', '-44,45': { type: 'BASIC_TOWER', select: 'last' }, '1,1': 'BASIC_TOWER',
  });
});

test('round trip: serialize(parse(x)) === x', () => {
  eq(serializeTiles(parseServerTiles(server)), server);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
