/** Harbors and the water around them (js/world/rules/harbor_rules.js). Run: node tests/test_harbor_rules.test.js */

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { DIRS, hexKey, hexToPixel, parseKey } from '../js/lib/hex.js';
import { harborFront, harborLinks, harborSite, harborsInView, harborsOn } from '../js/world/rules/harbor_rules.js';
import { wallLayoutFor } from '../js/world/rules/wall_rules.js';
import { setGround, setBasins, groundHeight, seatHeight } from '../js/world/scene/ground.js';
import { LAKE, WATER_VARIANTS, statesOf, waterVariant } from '../tools/terrain/autotile.js';
import { generate } from '../tools/terrain/generator.js';

const HOME = { q: 0, r: 0 };
const tile = (type, states) => ({ type, ...waterVariant(states) });
const around = (entries) => new Map(entries.map(([d, type, states]) => [hexKey(...DIRS[d]), tile(type, states)]));

// No water: no links. Bridges and rocks are none.
assert.equal(harborLinks(HOME, new Map()), null);
assert.equal(harborLinks(HOME, undefined), null);
assert.equal(harborLinks(HOME, new Map([[hexKey(...DIRS[2]), { type: 'bridge', variant: 'bridge_a', rot: 0 }]])), null);

// Every set of lake neighbors has a basin that is open to exactly these sides.
for (let mask = 1; mask < 64; mask++) {
  const open = DIRS.map((_, d) => !!(mask & (1 << d)));
  const lakes = DIRS.flatMap((_, d) => (open[d] ? [[d, 'lake', [0, 0, 0, 0, 0, 0]]] : []));
  const links = harborLinks(HOME, around(lakes));
  assert.deepEqual(links.open, open);
  assert.deepEqual(statesOf(links.basin.variant, links.basin.rot), open.map(Number));
  for (const [d] of lakes) {
    const shore = links.shores.get(hexKey(...DIRS[d]));
    assert.equal(statesOf(shore.variant, shore.rot)[(d + 3) % 6], LAKE, 'the neighbor opens to the harbor');
  }
  assert.ok(open[harborFront(open)], 'the front looks at water');
}

// A mole stands between two waters that are apart, none where the lake goes around the corner.
{
  const apart = around([[4, 'lake', [0, 0, 0, 0, 0, 0]], [5, 'lake', [0, 0, 0, 0, 0, 0]]]);
  assert.deepEqual(harborLinks(HOME, apart).moles, [4]);
  // Neighbor 4 sees neighbor 5 in direction 0, neighbor 5 sees neighbor 4 in direction 3
  const joined = around([[4, 'lake', [1, 0, 0, 0, 0, 0]], [5, 'lake', [0, 0, 0, 1, 0, 0]]]);
  assert.deepEqual(harborLinks(HOME, joined).moles, []);
}

// Every water tile of generated maps can open to a harbor on any side, and its model file is known.
{
  const variants = new Set();
  let checked = 0;
  for (const seed of [1, 7, 11]) {
    const { tiles } = generate({
      seed, radius: 30, spawnSpacing: 11, spawnClear: 3, lakeDensity: 0.07, lakeMin: 3, lakeMax: 30, riverDensity: 1.4,
      meander: 0.4, tributaries: 0.4, bridgeSpacing: 7, forestDensity: 0.14, forestCluster: 4, fieldDensity: 0.1,
      fieldCluster: 3, rockDensity: 0.04, rockSize: 0.5,
    });
    for (const [key, t] of tiles) {
      if (t.type !== 'lake' && t.type !== 'river') continue;
      const { q, r } = parseKey(key);
      DIRS.forEach(([dq, dr], d) => {
        const site = { q: q - dq, r: r - dr };
        if (['lake', 'river', 'bridge', 'rock'].includes(tiles.get(hexKey(site.q, site.r))?.type)) return;
        const links = harborLinks(site, tiles);
        assert.ok(links?.open[d], `${t.variant} does not open to a harbor in direction ${(d + 3) % 6}`);
        variants.add(links.shores.get(key).variant).add(links.basin.variant);
        checked++;
      });
    }
  }
  assert.ok(checked > 1000);
  for (const v of variants) assert.ok(WATER_VARIANTS[v], v);
  // The model files are not in git: checked only where they are installed
  const dir = new URL('../assets/3d_high/tiles/', import.meta.url);
  if (existsSync(new URL('lake_100000.glb', dir))) {
    for (const v of Object.keys(WATER_VARIANTS)) assert.ok(existsSync(new URL(`${v}.glb`, dir)), `${v}.glb is missing`);
  }
}

// Only waterside buildings with water next to them; no city wall across their docks.
{
  const terrain = around([[5, 'river', [0, 2, 0, 0, 2, 0]]]);
  const tiles = new Map([['0,0', { type: 'building', iid: 'HARBOR', anchor: true }], ['1,0', { type: 'building', iid: 'HUT', anchor: true }]]);
  const harbors = harborsOn(tiles, { HARBOR: { waterside: true }, HUT: {} }, terrain);
  assert.deepEqual([...harbors.keys()], ['0,0']);
  const pieces = (layout) => layout.pieces.filter((p) => p.key === '0,0').length;
  assert.equal(pieces(wallLayoutFor(tiles, terrain)), 5);
  assert.equal(pieces(wallLayoutFor(tiles, terrain, harbors)), 4);
}

// Harbors of neighbor empires: the same basin; a tile between two harbors opens to both of them.
{
  const terrain = around([[0, 'lake', [0, 0, 0, 0, 0, 0]]]);
  const tiles = new Map([['0,0', { type: 'building', iid: 'HARBOR', anchor: true }]]);
  const neighbors = new Map([
    ['2,0', { uid: 9, iid: 'HARBOR', tile_type: 'building' }], ['2,-1', { uid: 9, iid: 'HUT', tile_type: 'building' }],
    ['1,1', { uid: null, iid: null, tile_type: null }],
  ]);
  const catalog = { HARBOR: { waterside: true }, HUT: {} };
  const harbors = harborsInView({ tiles, neighbors, terrain }, catalog);
  assert.deepEqual([...harbors.keys()], ['0,0', '2,0']);
  const last = harbors.get('2,0').shores.get('1,0');
  assert.deepEqual(statesOf(last.variant, last.rot), [LAKE, 0, 0, LAKE, 0, 0]);
  assert.deepEqual([...harborsInView({ tiles, neighbors: new Map(), terrain }, catalog).keys()], ['0,0']);
  assert.equal(terrain.get('1,0').variant, waterVariant([0, 0, 0, 0, 0, 0]).variant, 'the season terrain stays as it is');
}

// Several hexes: linked one by one. Water next to one of them is enough, the others are a dry yard.
{
  const cells = [{ q: -1, r: 0 }, { q: 0, r: 0 }, { q: 1, r: 0 }];
  const lone = [0, 0, 0, 0, 0, 0];
  assert.equal(harborSite(cells, new Map()), null);
  const [west, middle, east] = harborSite(cells, new Map([['2,0', tile('lake', lone)]]));
  assert.deepEqual([west.basin, middle.basin], [null, null]);
  assert.deepEqual(east.open, [true, false, false, false, false, false]);
  assert.deepEqual(statesOf(east.basin.variant, east.basin.rot), [LAKE, 0, 0, 0, 0, 0], 'closed toward the yard');
  assert.deepEqual(middle.joint, [true, false, false, true, false, false]);

  // A lake tile that touches two of them opens to both, and their basins are one: no mole at the common corner
  const [, left, right] = harborSite(cells, new Map([['0,1', tile('lake', lone)]]));
  const shore = right.shores.get('0,1') ?? left.shores.get('0,1');
  assert.ok(left.open[5] && left.basin && !left.moles.length);
  assert.equal(statesOf(shore.variant, shore.rot)[2], LAKE);
  const both = harborSite(cells, new Map([['1,-1', tile('lake', lone)]]));
  const last = both[2].shores.get('1,-1');
  assert.deepEqual(statesOf(last.variant, last.rot), [0, 0, 0, 0, LAKE, LAKE]);
  assert.deepEqual(statesOf(both[1].basin.variant, both[1].basin.rot), [LAKE, LAKE, 0, 0, 0, 0]);
  assert.deepEqual([both[1].moles, both[2].moles], [[], []]);

  // On the map every hex counts, also for a neighbor empire
  const catalog = { PORT: { waterside: true } };
  const terrain = new Map([['2,0', tile('lake', lone)]]);
  const tiles = new Map(cells.map(({ q }) => [`${q},0`, { type: 'building', iid: 'PORT', anchor: q === 0 }]));
  assert.deepEqual([...harborsOn(tiles, catalog, terrain).keys()], ['-1,0', '0,0', '1,0']);
  const neighbors = new Map(cells.map(({ q }) => [`${q},0`, { uid: 9, iid: 'PORT', tile_type: 'building' }]));
  assert.deepEqual([...harborsInView({ tiles: new Map(), neighbors, terrain }, catalog).keys()], ['-1,0', '0,0', '1,0']);
}

// The harbor's hex is level at the water; the hexes around it keep their seat and rise again behind the bank.
{
  setGround({ tiles: [{ q: 0, r: 0, type: 'lake' }], height: { amplitude: 2, wavelength: 6, spacing: 4, shore: 2 }, seed: 5 });
  const site = { q: 9, r: 3 };
  const next = { q: 10, r: 3 };
  const c = hexToPixel(site.q, site.r, 1);
  const n = hexToPixel(next.q, next.r, 1);
  const before = { site: groundHeight(c.x, c.y), next: groundHeight(n.x, n.y), seat: seatHeight([next]) };
  assert.ok(before.site > 0.05 && before.next > 0.05);
  setBasins(['9,3']);
  for (let a = 0; a < 6; a++) assert.equal(groundHeight(c.x + 0.98 * Math.cos(a), c.y + 0.85 * Math.sin(a)), 0);
  assert.equal(seatHeight([site]), 0);
  assert.equal(groundHeight(n.x, n.y), before.next);
  assert.equal(seatHeight([next]), before.seat);
  setBasins([]);
  assert.equal(groundHeight(c.x, c.y), before.site);
}

console.log('harbor rules: ok');
