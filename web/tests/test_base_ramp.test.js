/** Ramps up to the bases (js/world/scene/base_ramp.js). Run: node tests/test_base_ramp.test.js */

import assert from 'node:assert/strict';
import { rampGeometry, walkProfile } from '../js/world/scene/base_ramp.js';
import { setGround } from '../js/world/scene/ground.js';
import { TILE_TOP } from '../js/world/scene/model_rules.js';

const path = [0, 1, 2, 3, 4].map((q) => ({ q, r: 0 }));
const tiles = (castle) => new Map([
  ['0,0', { type: 'spawnpoint' }], ['1,0', { type: 'path' }], ['2,0', { type: 'path' }],
  ['3,0', { type: 'path' }], ['4,0', castle],
]);

// The castle stands on the second floor, the path below it: a slope under the castle.
setGround({ height: { amplitude: 1 }, terraces: { levels: [[4, 0, 2], [5, 0, 2], [5, -1, 2], [4, 1, 2]], slopes: [[4, 0]] } });
for (const castle of [{ type: 'castle' }, { type: 'building', iid: 'BASE_BRONZE' }]) {
  const { heightAt, ends } = walkProfile(path, tiles(castle));
  const [end] = ends;
  assert.ok(end.ramp, 'a step gets a ramp');
  // no jump anywhere, and on the plate critters walk on the castle floor
  let before = heightAt(0);
  for (let u = 0.02; u <= 4; u += 0.02) {
    const h = heightAt(u);
    assert.ok(Math.abs(h - before) < 0.06, `step of ${h - before} at ${u}`);
    before = h;
  }
  assert.equal(heightAt(4), 1);
  assert.equal(heightAt(3.6), 1);
  assert.equal(heightAt(1), 0);

  // The ramp ends at the castle floor and its surface faces up.
  const { position, normal } = rampGeometry(end, 1).attributes;
  let top = -Infinity;
  for (let i = 0; i < position.count; i++) top = Math.max(top, position.getY(i));
  assert.ok(Math.abs(top - (TILE_TOP + 1 + 0.02)) < 1e-6);
  assert.ok(normal.getY(0) > 0.5);
}

// A spawnpoint replaced by a city gate gets no ramp and no floor of its own.
setGround({ height: { amplitude: 1 }, terraces: { levels: [[0, 0, 2], [-1, 0, 2], [-1, 1, 2], [0, -1, 2]], slopes: [[0, 0]] } });
const open = walkProfile(path, tiles({ type: 'castle' }));
const gated = walkProfile(path, tiles({ type: 'castle' }), new Set(['0,0']));
assert.equal(open.ends.length, gated.ends.length + 1);
assert.ok(gated.ends.every((end) => end.tile.type !== 'spawnpoint'));

// Level ground: no ramp. No relief: flat.
setGround({ height: { amplitude: 1 }, terraces: { levels: [], slopes: [] } });
assert.ok(walkProfile(path, tiles({ type: 'castle' })).ends.every((end) => !end.ramp));
setGround(null);
assert.equal(walkProfile(path, tiles({ type: 'castle' })).heightAt(3.7), 0);

console.log('base ramp tests passed');
