/** World terrain generator (web/tools/terrain). Run: node tests/test_terrain_gen.test.js */

import assert from 'node:assert/strict';
import { DIRS, hexDisk } from '../js/lib/hex.js';
import { generate, serialize, deserialize, rotateOffset, ROCK_SHAPES } from '../tools/terrain/generator.js';
import { statesOf, deckEdges, waterVariant, WATER_VARIANTS, rotateStates, LAKE, RIVER } from '../tools/terrain/autotile.js';

const nb = (q, r, d) => `${q + DIRS[d][0]},${r + DIRS[d][1]}`;
const isWater = (t) => t && ['lake', 'river', 'bridge'].includes(t.type);

// Every one of the 64 lake masks and every rotation of every river model resolves.
for (let m = 0; m < 64; m++) {
  assert.ok(waterVariant([0, 1, 2, 3, 4, 5].map((i) => (m >> i) & 1)), `lake mask ${m}`);
}
for (const states of Object.values(WATER_VARIANTS)) {
  for (let k = 0; k < 6; k++) assert.ok(waterVariant(rotateStates(states, k)));
}

// Model rotation and offset rotation agree: rotating DIRS[i] by k gives DIRS[i + k].
for (let i = 0; i < 6; i++) {
  for (let k = 0; k < 6; k++) assert.deepEqual(rotateOffset(DIRS[i], k), DIRS[(i + k) % 6]);
}

assert.deepEqual(serialize(generate({ seed: 7, radius: 40 })), serialize(generate({ seed: 7, radius: 40 })), 'deterministic');
assert.notDeepEqual(serialize(generate({ seed: 7, radius: 40 })).tiles, serialize(generate({ seed: 8, radius: 40 })).tiles);

const EXTREME = { lakeDensity: 0.25, riverDensity: 2, rockDensity: 0.15, tributaries: 1 };
let bridges = 0;
let mouths = 0;
let forks = 0;
for (let seed = 1; seed <= 24; seed++) {
  const world = generate({ seed, radius: 45, ...(seed % 2 ? {} : EXTREME) });
  const { tiles, params, slots } = world;
  assert.equal(world.unreachable, 0, `seed ${seed}: every spawn slot is reachable`);
  for (const s of slots) {
    for (const h of hexDisk(s.q, s.r, params.spawnClear)) {
      assert.ok(!tiles.has(`${h.q},${h.r}`), `seed ${seed}: spawn zone is grass`);
    }
  }
  for (const [k, t] of tiles) {
    const [q, r] = k.split(',').map(Number);
    if (t.type === 'bridge') {
      bridges++;
      for (const d of deckEdges(t.variant, t.rot)) assert.ok(!isWater(tiles.get(nb(q, r, d))), `seed ${seed}: bridge lands on land`);
    }
    if (t.variant?.startsWith('mouth')) mouths++;
    if (t.variant === 'river_fork') forks++;
    if (t.type === 'rock' && t.variant) {
      for (const o of ROCK_SHAPES[t.variant]) {
        const [dq, dr] = rotateOffset(o, t.rot);
        assert.deepEqual(tiles.get(`${q + dq},${r + dr}`)?.anchor, [q, r], `seed ${seed}: rock shape is complete`);
      }
    }
    if (!isWater(t)) continue;
    // Both sides of a water edge agree: lake meets lake, channel meets channel.
    statesOf(t.variant, t.rot).forEach((state, d) => {
      const other = tiles.get(nb(q, r, d));
      const back = isWater(other) ? statesOf(other.variant, other.rot)[(d + 3) % 6] : 0;
      const outside = Math.max(Math.abs(q + DIRS[d][0]), Math.abs(r + DIRS[d][1]), Math.abs(q + r + DIRS[d][0] + DIRS[d][1])) > params.radius;
      if (outside) return;
      if (state === RIVER) assert.equal(back, RIVER, `seed ${seed}: open river edge at ${k} dir ${d}`);
      else if (state === LAKE) assert.equal(back, LAKE, `seed ${seed}: open lake edge at ${k} dir ${d}`);
      else assert.equal(back, 0, `seed ${seed}: bank against water at ${k} dir ${d}`);
    });
  }
  // Lake sizes stay within the limits (repairs may split a lake).
  if (world.repairs === 0) {
    const seen = new Set();
    for (const [k, t] of tiles) {
      if (t.type !== 'lake' || seen.has(k)) continue;
      const queue = [k];
      seen.add(k);
      for (let i = 0; i < queue.length; i++) {
        const [q, r] = queue[i].split(',').map(Number);
        for (let d = 0; d < 6; d++) {
          const n = nb(q, r, d);
          if (tiles.get(n)?.type === 'lake' && !seen.has(n)) { seen.add(n); queue.push(n); }
        }
      }
      assert.ok(queue.length >= params.lakeMin && queue.length <= params.lakeMax, `seed ${seed}: lake of ${queue.length}`);
    }
  }
  const data = JSON.parse(JSON.stringify(serialize(world)));
  assert.deepEqual(serialize(deserialize(data)), data, 'file round trip');
}
assert.ok(bridges > 50 && mouths > 20 && forks > 5, `features appear (bridges ${bridges}, mouths ${mouths}, forks ${forks})`);

console.log('terrain generator: ok');
