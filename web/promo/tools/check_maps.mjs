#!/usr/bin/env node
/**
 * Checks the promo maps against the rules of the game: they must be empires a player could own.
 *
 *   node promo/tools/check_maps.mjs [map ...]      (exit code 1 when a rule is broken)
 */

import { readFileSync } from 'node:fs';
import { DIRS, hexKey, parseKey } from '../../js/lib/hex.js';
import { harborSite } from '../../js/world/rules/harbor_rules.js';
import { wallLayoutFor } from '../../js/world/rules/wall_rules.js';
import { deckEdges } from '../../tools/terrain/autotile.js';
import { MAX_STRAIGHT, pathStats } from './maze_layout.mjs';
import { findPath } from './map_tools.mjs';

const MAPS = process.argv.length > 2 ? process.argv.slice(2) : ['promo-valley', 'promo-fortress'];
/** Steps two lanes may run side by side with one hex between them. */
const MAX_PARALLEL = 10;
const HARBOR = /^(HARBOR|TOLL_HARBOR|SHIPYARD|STEAMSHIP_DOCKS|CONTAINER_PORT)$/;
let failed = 0;

for (const name of MAPS) {
  const map = JSON.parse(readFileSync(new URL(`../../tools/fixtures/maps/${name}.json`, import.meta.url), 'utf8'));
  const terrain = new Map(map.terrain.tiles.map((t) => [hexKey(t.q, t.r), t]));
  const slopes = new Set(map.terrain.terraces.slopes.map(([q, r]) => hexKey(q, r)));
  const say = (ok, text) => { if (!ok) { failed++; console.log(`  FAIL ${name}: ${text}`); } };

  const bridge = terrain.get(hexKey(map.bridge.q, map.bridge.r));
  say(bridge?.type === 'bridge', 'no bridge on the way to the gate');
  const deck = deckEdges(bridge.variant, bridge.rot).map((d) => hexKey(map.bridge.q + DIRS[d][0], map.bridge.r + DIRS[d][1]));
  say(deck.every((k) => !['lake', 'river', 'rock'].includes(terrain.get(k)?.type)), 'the bridge leads into water or rock');

  map.stages.forEach((stage, i) => {
    const at = `stage ${i} (${stage.era}):`;
    const tiles = Object.entries(stage.tiles);
    for (const [k] of tiles) say(!['lake', 'river', 'bridge', 'rock'].includes(terrain.get(k)?.type), `${at} ${k} stands on ${terrain.get(k)?.type}`);

    const found = findPath(stage.tiles);
    say(JSON.stringify(found) === JSON.stringify(stage.path), `${at} the search of the server finds another path`);
    const lane = stage.path.slice(0, -1).map(([q, r]) => ({ q, r }));
    const { straight, parallel } = pathStats(lane);
    say(straight <= MAX_STRAIGHT, `${at} ${straight} steps straight on`);
    say(parallel <= MAX_PARALLEL, `${at} ${parallel} steps beside another lane`);

    const buildings = new Map();
    for (const [k, v] of tiles) if (v?.iid) buildings.set(v.iid, [...(buildings.get(v.iid) ?? []), { ...parseKey(k), anchor: !!v.anchor }]);
    for (const [iid, cells] of buildings) {
      say(cells.filter((c) => c.anchor).length === 1, `${at} ${iid} stands there ${cells.filter((c) => c.anchor).length} times`);
      if (!HARBOR.test(iid)) continue;
      say(!!harborSite(cells, terrain), `${at} ${iid} has no water`);
      say(cells.every((c) => !slopes.has(hexKey(c.q, c.r))), `${at} ${iid} stands on a slope`);
    }
    say(tiles.filter(([, v]) => v === 'spawnpoint').length === 1, `${at} more than one spawnpoint`);

    const own = new Map(tiles.map(([k, v]) => [k, typeof v === 'string' ? { type: v } : v]));
    const { gates } = wallLayoutFor(own, terrain, null);
    say(gates.length === 1, `${at} ${gates.length} gates`);
    say(gates[0]?.chord < 4.2, `${at} the gate is ${gates[0]?.chord.toFixed(1)} wide`);
  });
  const last = pathStats(map.stages.at(-1).path.slice(0, -1).map(([q, r]) => ({ q, r })));
  console.log(`${name}: ${map.stages.length} stages checked, maze ${JSON.stringify(last)}`);
}
console.log(failed ? `${failed} problems` : 'all maps follow the rules');
process.exit(failed ? 1 : 0);
