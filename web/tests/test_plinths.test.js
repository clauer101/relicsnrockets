/** Plinths under buildings and towers (js/world/scene/plinths.js). Run: node tests/test_plinths.test.js */

import assert from 'node:assert/strict';
import { PlinthLayer, plinthGeometry } from '../js/world/scene/plinths.js';

const state = (tiles, neighbors = []) => ({ tiles: new Map(tiles), neighbors: new Map(neighbors), path: [], gated: new Set(), on() {} });
const catalog = { TEMPLE: { era: 'iron' }, LASER_TOWER: { era: 'future' } };
const eras = (s, ownEra) => [...new PlinthLayer({}, s, { catalog, ownEra: () => ownEra })._groups()]
  .map((g) => [g.era, g.cells.length]);

// A building is one group; towers, buildings and own bases get their era.
assert.deepEqual(eras(state([
  ['0,0', { type: 'building', iid: 'TEMPLE' }],
  ['1,0', { type: 'building', iid: 'TEMPLE' }],
  ['2,0', { type: 'LASER_TOWER' }],
  ['3,0', { type: 'castle' }],
  ['4,0', { type: 'empty' }],
]), 'medieval'), [['iron', 2], ['future', 1], ['medieval', 1]]);

// Foreign structures use their own era; foreign bases and unknown items the first one.
assert.deepEqual(eras(state([], [
  ['0,0', { uid: 2, iid: 'LASER_TOWER', tile_type: 'LASER_TOWER' }],
  ['1,0', { uid: 2, iid: 'TEMPLE', tile_type: 'building' }],
  ['2,0', { uid: 2, iid: null, tile_type: 'castle' }],
  ['3,0', { uid: 2, iid: 'NOPE', tile_type: 'NOPE' }],
]), 'medieval'), [['future', 1], ['iron', 1], ['stone', 1], ['stone', 1]]);

// The texture keeps its size: v spans height / repeat.
{
  const { uv, position, normal } = plinthGeometry(2, 0.5).attributes;
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(normal.getY(i)) > 0.9) continue;
    assert.ok(Math.abs(uv.getY(i) - position.getY(i) / 0.5) < 1e-6);
  }
}

// A footing is exactly as large as the flat top of a tile.
{
  const { position } = plinthGeometry(1, 1).attributes;
  let widest = 0;
  for (let i = 0; i < position.count; i++) widest = Math.max(widest, Math.abs(position.getX(i)));
  assert.ok(Math.abs(widest - 0.925) < 1e-6);
}

console.log('plinths: ok');
