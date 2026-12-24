/** World terrain generator (web/tools/terrain). Run: node tests/test_terrain_gen.test.js */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DIRS, hexDisk, hexDistance, hexToPixel, hexCorners } from '../js/lib/hex.js';
import { generate, serialize, deserialize, rotateOffset, ROCK_SHAPES } from '../tools/terrain/generator.js';
import { refineTriangle, weld } from '../tools/terrain/refine.js';
import { createHeightField, steepestHexes } from '../tools/terrain/heightfield.js';
import { buildTerraces, clearSlopes, terraceField } from '../tools/terrain/terraces.js';
import { convexHull, footprintSamples, levelSeat, restOnGround, tiltSeat } from '../tools/terrain/seating.js';
import { layoutTown, TOWN_BUILDINGS, TOWN_TOWERS } from '../tools/terrain/town.js';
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

// Height profile: water is level, land is continuous and bounded.
{
  const world = generate({ seed: 3, radius: 30 });
  const heightAt = createHeightField(world, { amplitude: 1 });
  let highest = 0;
  for (const c of hexDisk(0, 0, 20)) {
    const p = hexToPixel(c.q, c.r, 1);
    const h = heightAt(p.x, p.y);
    highest = Math.max(highest, h);
    assert.ok(h >= 0 && h <= 1);
    assert.ok(Math.abs(heightAt(p.x + 0.05, p.y) - h) < 0.05, 'no jumps');
    if (isWater(world.tiles.get(`${c.q},${c.r}`))) {
      for (const k of hexCorners(p.x, p.y, 1)) assert.equal(heightAt(k.x, k.y), 0, 'water is level');
    }
  }
  assert.ok(highest > 0.3, `there are hills (${highest})`);

  // Plateau tiles are level, and no slope is steep.
  for (const spacing of [3, 4, 6]) {
    const field = createHeightField(world, { amplitude: 1, spacing });
    for (const c of hexDisk(0, 0, 4)) {
      const p = hexToPixel(c.q * spacing, c.r * spacing, 1);
      for (const k of hexCorners(p.x, p.y, 1)) {
        assert.ok(Math.abs(field(k.x, k.y) - field(p.x, p.y)) < 1e-9, `plateau is level (spacing ${spacing})`);
      }
    }
    for (let x = -20; x < 20; x += 0.37) {
      for (let z = -20; z < 20; z += 0.41) {
        const slope = Math.hypot(field(x + 0.05, z) - field(x, z), field(x, z + 0.05) - field(x, z)) / 0.05;
        assert.ok(slope < 2.4 / spacing, `slope ${slope} (spacing ${spacing})`);
      }
    }
  }
}

// Refining keeps shared edges identical and leaves short or vertical triangles alone.
{
  const [a, b, c, d] = [[0, 0, 0], [2, 0, 0], [1, 0, 1.5], [1, 0, -1.5]];
  const onEdge = (tris) => [...new Set(tris.flat().filter((v) => v[2] === 0).map((v) => v[0]))].sort();
  const upper = refineTriangle([a, b, c], []);
  assert.ok(upper.length > 1);
  assert.deepEqual(onEdge(upper), onEdge(refineTriangle([b, a, d], [])), 'no cracks along a shared edge');
  assert.equal(refineTriangle([[0, 0, 0], [0.1, 3, 0], [0.2, 0, 0.1]], []).length, 1);
  const welded = weld(upper.flat());
  assert.ok(welded.vertices.length < upper.length * 2);
  assert.deepEqual(welded.index.map((i) => welded.vertices[i]), upper.flat());
}

// Test buildings go on the slopes, apart from each other.
{
  const field = createHeightField(generate({ seed: 3, radius: 30 }), { amplitude: 1 });
  const picked = steepestHexes(field, hexDisk(0, 0, 8), 10);
  assert.equal(picked.length, 10);
  for (const a of picked) for (const b of picked) assert.ok(a === b || hexDistance(a, b) > 1);
  const p = hexToPixel(picked[0].q, picked[0].r, 1);
  const heights = hexCorners(p.x, p.y, 1).map((c) => field(c.x, c.y));
  assert.ok(Math.max(...heights) - Math.min(...heights) > 0.05, 'stands on a slope');
}

// Rigid buildings: the tilt follows the slope, a level one stands on the highest ground.
{
  const slope = (x, z) => 0.2 * x - 0.1 * z + 1;
  const seat = tiltSeat(slope, 2, 3, 0.8);
  assert.ok(Math.abs(seat.height - slope(2, 3)) < 1e-9);
  assert.ok(Math.abs(seat.slopeX - 0.2) < 1e-9 && Math.abs(seat.slopeZ + 0.1) < 1e-9);
  const hull = convexHull([[0, 0], [1, 0], [0.5, 0.5], [1, 1], [0, 1], [0.5, 0]]);
  assert.equal(hull.length, 4);
  const { top, bottom } = levelSeat(slope, hull);
  assert.ok(Math.abs(top - slope(1, 0)) < 1e-9 && Math.abs(bottom - slope(0, 1)) < 1e-9);
}

// A tilted floor on curved ground is lifted until nothing pokes through it.
{
  const bulge = (x, z) => 0.5 - (x - 0.2) ** 2 - z * z;
  const points = footprintSamples([[-1, -1], [1, -1], [1, 1], [-1, 1]]).map(([x, z]) => [x, 0.1 * x, z]);
  const { lift, depth } = restOnGround(bulge, points);
  for (const [x, y, z] of points) {
    assert.ok(y + lift >= bulge(x, z) - 1e-9, 'above the ground');
    assert.ok(y + lift - depth <= bulge(x, z) + 1e-9, 'the plinth reaches the ground');
  }
}

// The preview town shows every model on open land and builds on no hex twice.
{
  const town = layoutTown({ q: 2, r: -1 }, () => false);
  assert.equal(new Set(town.map((h) => `${h.q},${h.r}`)).size, town.length);
  const models = new Set(town.map((h) => h.model));
  for (const n of TOWN_BUILDINGS) assert.ok(models.has(`buildings/${n}`), n);
  for (const n of TOWN_TOWERS) assert.ok(models.has(`towers/${n}`), n);
  const lakes = layoutTown({ q: 0, r: 0 }, (q) => q > 2);
  assert.equal(new Set(lakes.map((h) => h.model)).size, TOWN_BUILDINGS.length + TOWN_TOWERS.length, 'grows around water');
}

// Large buildings occupy their whole footprint, and no tile twice.
{
  const shapes = [[[0, 0], [1, 0]], [[-1, 0], [0, 0], [1, 0]], [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]]];
  const footprints = new Map(TOWN_BUILDINGS.map((n, i) => [`buildings/${n}`, shapes[i % shapes.length]]));
  const town = layoutTown({ q: 0, r: 0 }, (q) => q > 6, footprints);
  const cells = town.flatMap((h) => h.cells.map((c) => `${c.q},${c.r}`));
  assert.equal(new Set(cells).size, cells.length);
  assert.ok(town.flatMap((h) => h.cells).every((c) => c.q <= 6), 'nothing on blocked tiles');
  for (const { model, q, r, cells: own } of town) {
    assert.deepEqual(own, (footprints.get(model) ?? [[0, 0]]).map(([dq, dr]) => ({ q: q + dq, r: r + dr })));
  }
  const models = new Set(town.map((h) => h.model));
  for (const n of TOWN_BUILDINGS) assert.ok(models.has(`buildings/${n}`), n);
}

// Terraces: three floors, level tiles, only slope tiles climb, water stays at sea level.
{
  const world = generate({ seed: 11, radius: 40 });
  const terraces = buildTerraces(world, { wavelength: 6, shore: 2 });
  const floors = new Map(terraces.levels.map(([q, r, f]) => [`${q},${r}`, f]));
  const slopes = new Set(terraces.slopes.map(([q, r]) => `${q},${r}`));
  const heightAt = terraceField(terraces, 2);
  assert.ok(slopes.size > 0 && floors.size > slopes.size);
  assert.deepEqual([...new Set(floors.values())].sort(), [1, 2]);
  for (const { q, r } of hexDisk(0, 0, 39)) {
    const k = `${q},${r}`;
    const c = hexToPixel(q, r, 1);
    const points = [[c.x, c.y], ...hexCorners(c.x, c.y, 0.98).map((p) => [p.x, p.y])];
    if (!slopes.has(k)) for (const [x, z] of points) assert.ok(Math.abs(heightAt(x, z) - (floors.get(k) ?? 0)) < 1e-9, `level ${k}`);
    if (['lake', 'river', 'bridge'].includes(world.tiles.get(k)?.type)) assert.ok(!floors.has(k) && !slopes.has(k), `water ${k}`);
  }
  // No jumps at the borders between tiles
  for (let x = -20; x < 20; x += 0.05) assert.ok(Math.abs(heightAt(x + 0.05, 1.3) - heightAt(x, 1.3)) < 0.35, `jump at ${x}`);
  // The clearing around the central spawn position is one level area
  const center = floors.get('0,0') ?? 0;
  for (const { q, r } of hexDisk(0, 0, world.params.spawnClear)) {
    assert.ok(!slopes.has(`${q},${r}`) && (floors.get(`${q},${r}`) ?? 0) === center);
  }
  const byWater = (t) => t.slopes.some(([q, r]) => hexDisk(q, r, 1)
    .some((h) => ['lake', 'river'].includes(world.tiles.get(`${h.q},${h.r}`)?.type)));
  assert.ok(!byWater(terraces), 'shore 2: the banks are level');
  const banks = buildTerraces(world, { wavelength: 6, shore: 1 });
  assert.ok(byWater(banks), 'shore 1: slopes down to the water');
  assert.ok(banks.levels.every(([q, r]) => !['lake', 'river', 'bridge'].includes(world.tiles.get(`${q},${r}`)?.type)));
  const bare = clearSlopes(world.tiles, terraces.slopes);
  assert.ok(bare.size < world.tiles.size);
  for (const [k, t] of bare) {
    assert.ok(!['forest', 'field', 'rock'].includes(t.type) || !slopes.has(k), `bare slope ${k}`);
    if (t.type === 'rock') assert.ok(bare.has(t.anchor.join(',')), 'no half rock');
  }
  const data = JSON.parse(JSON.stringify(terraces));
  assert.equal(terraceField(data, 2)(0, 0), center);
}

// The designer looks its controls up by id: a duplicate silently returns the wrong element.
{
  const html = readFileSync(new URL('../tools/terrain-designer.html', import.meta.url), 'utf8');
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
}

console.log('terrain generator: ok');
