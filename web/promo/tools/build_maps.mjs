#!/usr/bin/env node
/**
 * Generates the promo maps: empires in the two landscapes of worlds.mjs.
 *
 *   promo-valley.json    the lake valley: stage 0–7 stone → medieval for the time-lapse, stage 8 the future city
 *   promo-fortress.json  the medieval mountain fortress: stage 0 before, stage 1 after the last towers are placed
 *
 * Every file: {terrain, tiles, path, stages:[{era, tiles, path}], harbor, bridge, approach}. The top-level
 * tiles are stage 0, so the file opens in the game with ?harness=<name>.
 *
 * Growth follows the maze backwards: a stage owns the last `m` steps of the path and the land around them, the
 * spawnpoint (the city gate) moves outward with the empire. Buildings gather in quarters, towers at the bends;
 * clearings stay open where they are no shortcut for the critters.
 *
 * Usage: node web/promo/tools/build_maps.mjs
 */

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { hexDisk, hexKey, hexNeighbors, parseKey } from '../../js/lib/hex.js';
import { harborSite } from '../../js/world/rules/harbor_rules.js';
import { valueNoise } from '../../tools/terrain/generator.js';
import { keyOf, pos } from './land.mjs';
import { findPath } from './map_tools.mjs';
import { bendAt, pathHolds, pathStats } from './maze_layout.mjs';
import { buildWorld } from './worlds.mjs';

const ROOT = new URL('../../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const OUT = `${ROOT}/web/tools/fixtures/maps`;

// ── Data ─────────────────────────────────────────────────

const ERAS = ['stone', 'neolithic', 'bronze', 'iron', 'medieval', 'renaissance', 'industrial', 'modern', 'future'];
/** Footprints (python_server/src/gameserver/models/footprints.py). */
const FOOTPRINTS = {
  single: [[0, 0]],
  '2-strip': [[0, 0], [1, 0]],
  '3-strip': [[-1, 0], [0, 0], [1, 0]],
  '3-triangle': [[0, 0], [1, 0], [0, 1]],
  '5-triangle': [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]],
  '4-block': [[0, 0], [1, 0], [0, 1], [1, 1]],
};
const BASES = {
  stone: 'single', neolithic: 'single', bronze: '2-strip', iron: '2-strip', medieval: '3-triangle',
  renaissance: '3-triangle', industrial: '4-block', modern: '4-block', future: '5-triangle',
};
const TOWERS = {
  stone: ['BASIC_TOWER', 'SLING_TOWER'],
  neolithic: ['DOUBLE_SLING_TOWER', 'SPIKE_TRAP'],
  bronze: ['ARROW_TOWER', 'BALLISTA_TOWER', 'FIRE_TOWER'],
  iron: ['COLD_TOWER', 'CATAPULTS', 'ARBELESTE_TOWER', 'CROSSBOW_TOWER'],
  medieval: ['TAR_TOWER', 'HEAVY_TOWER', 'BOILING_OIL', 'CANNON_TOWER'],
  renaissance: ['RIFLE_TOWER', 'BOMBARD_TOWER', 'ICE_TOWER'],
  industrial: ['FLAME_THROWER', 'STEAM_CANNON', 'SHOCK_TOWER', 'GATLING_TOWER'],
  modern: ['PARALYZNG_TOWER', 'NAPALM_THROWER', 'MG_TOWER', 'RADAR_TOWER', 'ANTI_AIR_TOWER'],
  future: ['SNIPER_TOWER', 'LASER_TOWER', 'ROCKET_TOWER'],
};
/** Harbors by era: iid and footprint (all `waterside`). */
export const HARBORS = {
  bronze: ['HARBOR', 'single'], iron: ['HARBOR', 'single'], medieval: ['TOLL_HARBOR', '2-strip'], renaissance: ['SHIPYARD', '2-strip'],
  industrial: ['STEAMSHIP_DOCKS', '3-strip'], modern: ['CONTAINER_PORT', '3-strip'], future: ['CONTAINER_PORT', '3-strip'],
};

/** Which part of the town a building belongs to; the rest goes where there is room. */
const QUARTER_OF = {
  harbor: 'EXCHANGE_POST TRADING_POST GRANARY MARKET_PLACE MERCHANT_GUILD BANK STOCK_MARKET CARTOGRAPHER COLONIAL_OFFICE SUPPLY_CHAIN DERIVATIVE_MARKET NAVIGATION_SYSTEM',
  castle: 'SHRINE TRIBAL_COUNCIL TEMPLE CHURCH CHAPEL CATHEDRAL MONASTERY CASTLE MANOR THE_KINGS_LAIR SOVEREIGN_GUARD COURTHOUSE PARLIAMENT EMPERORS_PALACE THE_WORLD_WONDER FEDERAL_RESERVE NATIONAL_ARCHIVE',
  craft: 'WORK_SHOP KILN TOOL_SHOP BRONZE_FOUNDRY FORGE ARTISANS_WORKSHOP TREADWHEEL_CRANE AQUEDUCT GUILD GUNSMITH FACTORY HEAVY_EQUIPMENT RAIL_ROADS NUCLEAR_POWER_PLANT ROBO_MANUFACTURE FUSION_REACTOR NANOFABRICATOR',
  learning: 'EPIC_DRAWINGS SCRIBE_HUT SCRIBAL_SCHOOL LIBRARY LORE_COLLECTION THEATER OBSERVATORY ACADEMY MUSEUM LABORATORY BOTANIC_GARDENS UNIVERSITY ARCHIVES OPERA_HOUSE ARTS_GALLERY RESEARCH_LAB QUANTUM_COMPUTING_CENTER AGI SPACE_CENTER THINK_TANK',
  gate: 'BOW_MAKER WATCH_TOWER BOOT_CAMP TOWN_GUARD QUARTERMASTER PARADE_GROUND TRIUMPHAL_ARC DEFENSE_MINISTRY AIRFIELD ELITE_ACADEMY WMD_SITE CYBER_COMMAND MECH_WARRIOR_LAB DEFENSE_DEPARTMENT',
};
const QUARTER = new Map(Object.entries(QUARTER_OF).flatMap(([name, list]) => list.split(' ').map((iid) => [iid, name])));

/** Buildings with a model: [{iid, era, fp}] in the order of buildings.yaml. */
function loadBuildings() {
  const lines = readFileSync(`${ROOT}/python_server/config/buildings.yaml`, 'utf8').split(/\r?\n/);
  const have = new Set(readdirSync(`${ROOT}/web/assets/3d_high/buildings`).map((f) => f.replace('.glb', '').toUpperCase()));
  const list = [];
  let cur = null;
  for (const l of lines) {
    let m = /^([A-Z][A-Z0-9_]+):\s*$/.exec(l);
    if (m) { cur = { iid: m[1], era: null, fp: 'single', plain: true }; list.push(cur); continue; }
    if (!cur) continue;
    if ((m = /^ {2}era: (\S+)/.exec(l))) cur.era = m[1];
    if ((m = /^ {2}footprint: (\S+)/.exec(l))) cur.fp = m[1];
    if (/^ {2}(placement: border|waterside: true)/.test(l)) cur.plain = false;
  }
  return list.filter((b) => b.era && b.plain && !b.iid.startsWith('BASE_') && have.has(b.iid) && FOOTPRINTS[b.fp]);
}
const BUILDINGS = loadBuildings();
const eraIndex = (e) => ERAS.indexOf(e);

const hash = (text) => {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cellsOf = (anchor, fp) => FOOTPRINTS[fp].map(([dq, dr]) => ({ q: anchor.q + dq, r: anchor.r + dr }));

// ── One empire ───────────────────────────────────────────

class Town {
  /**
   * @param {ReturnType<typeof buildWorld>} world
   * @param {Object<string, number[]>} quarters  name → [x, z]
   * @param {{iid:string, at:number[]}[]} fixed  buildings with a place of their own
   */
  constructor(world, quarters, fixed = []) {
    this.world = world;
    this.quarters = quarters;
    this.fixed = fixed;
    this.terrain = new Map(world.terrain.tiles.map((t) => [hexKey(t.q, t.r), t]));
    this.steep = new Set(world.terrain.terraces.slopes.map(([q, r]) => hexKey(q, r)));
    this.lanes = new Set(world.path.map(keyOf));
    this.zone = new Set(world.zone.map(keyOf));
    this.noise = valueNoise(world.world.seed + 77);
    /** iid → cells, kept from stage to stage */
    this.placed = new Map();
    this.harbor = world.world.harbor ? this.findHarbor(world.world.harbor.at) : null;
    this.dock = new Set((this.harbor?.site ?? []).map(keyOf));
    /** tower hex → {born: stage era index, era: index} */
    this.towers = new Map();
  }

  /** Shore site for the three-hex harbor; every earlier harbor stands on a part of it. */
  findHarbor(near) {
    const usable = (h) => this.world.own.has(keyOf(h)) && !this.lanes.has(keyOf(h)) && !this.zone.has(keyOf(h)) && !this.steep.has(keyOf(h));
    const docks = (cells) => harborSite(cells, this.terrain)?.reduce((n, s) => n + s.open.filter(Boolean).length, 0) ?? 0;
    const sites = [...this.world.own].map(parseKey).map((h) => ({ h, cells: cellsOf(h, '3-strip') }))
      .filter(({ cells }) => cells.every(usable) && docks(cells) >= 2)
      .map((s) => ({ ...s, score: gap(pos(s.h), near) - docks(s.cells) * 0.8 }))
      .sort((a, b) => a.score - b.score);
    if (!sites.length) throw new Error('no harbor site');
    const site = sites[0].cells;
    const best = (list) => list.reduce((a, b) => (docks(b.cells) > docks(a.cells) ? b : a));
    const anchors = {
      single: best(site.map((h) => ({ anchor: h, cells: [h] }))),
      '2-strip': best([site[0], site[1]].map((h) => ({ anchor: h, cells: cellsOf(h, '2-strip') }))),
      '3-strip': { anchor: site[1], cells: site },
    };
    return { site, anchors, docks: Object.fromEntries(Object.entries(anchors).map(([k, v]) => [k, docks(v.cells)])) };
  }

  /** The empire of a stage: land around the last `m` steps, open land in front of its gate. */
  land(path, era) {
    const { own } = this.world;
    const full = path.length === this.world.path.length;
    if (full) return new Set(own);
    const gate = pos(path[0]);
    const inward = pos(path[1]).map((v, i) => v - gate[i]);
    const len = Math.hypot(...inward);
    const near = [...path.map(pos), ...this.world.zone.map(pos)];
    const kept = new Set(path.map(keyOf));
    const land = new Set([...own].filter((k) => {
      if (kept.has(k)) return true;
      const p = pos(parseKey(k));
      const d = Math.min(...near.map((n) => gap(n, p)));
      const ahead = ((gate[0] - p[0]) * inward[0] + (gate[1] - p[1]) * inward[1]) / len;
      if (ahead > 0.2 && gap(p, gate) < 4) return false;
      return d <= 2.1 + (this.noise(p[0] / 3 + 60, p[1] / 3 + 60) - 0.5) * 1.6 || d < 1.8;
    }));
    if (HARBORS[era] && this.harbor) for (const h of this.harbor.site) for (const n of [h, ...hexNeighbors(h.q, h.r)]) if (own.has(keyOf(n))) land.add(keyOf(n));
    // no holes and no single teeth in the outline; later path stays outside
    const count = (k) => { const { q, r } = parseKey(k); return hexNeighbors(q, r).filter((n) => land.has(keyOf(n))).length; };
    const later = new Set(this.world.path.slice(0, this.world.path.length - path.length).map(keyOf));
    const front = (k) => { const p = pos(parseKey(k)); return ((gate[0] - p[0]) * inward[0] + (gate[1] - p[1]) * inward[1]) / len > 0.2 && gap(p, gate) < 4; };
    for (let i = 0; i < 3; i++) {
      for (const k of own) if (!land.has(k) && !front(k) && !later.has(k) && count(k) >= 4) land.add(k);
      for (const k of [...land]) if (!this.lanes.has(k) && !this.dock.has(k) && count(k) <= 2) land.delete(k);
    }
    return land;
  }

  /** Tower kind of a hex: neighbors share a kind (groups), some are upgraded with every era. */
  tower(k, cap) {
    const known = this.towers.get(k);
    if (!known) this.towers.set(k, { era: Math.max(0, cap - (hash(`${k}:age`) < 0.45 ? 1 : 0)) });
    else for (let e = known.era + 1; e <= cap; e++) if (hash(`${k}:${e}`) < 0.34) known.era = e;
    const { era } = this.towers.get(k);
    const [x, z] = pos(parseKey(k));
    const pool = TOWERS[ERAS[era]];
    return pool[Math.floor(Math.min(0.999, Math.max(0, (this.noise(x / 2.6 + 11, z / 2.6 + 11) * 0.75 + hash(k) * 0.25 - 0.18) / 0.64)) * pool.length)];
  }

  /** Put new buildings of the era into their quarters. `share`: most hexes buildings may take. */
  build(land, path, cap, share, wanted) {
    const taken = new Set([...this.placed.values()].flat().map(keyOf));
    const lanes = new Set(path.map(keyOf));
    const free = (h) => { const k = keyOf(h); return land.has(k) && !this.lanes.has(k) && !this.zone.has(k) && !this.dock.has(k) && !taken.has(k); };
    const room = [...land].filter((k) => !this.lanes.has(k) && !this.zone.has(k) && !this.dock.has(k)).length;
    const put = (iid, cells) => { this.placed.set(iid, cells); cells.forEach((c) => taken.add(keyOf(c))); };
    for (const { iid, at } of this.fixed) {
      const b = BUILDINGS.find((x) => x.iid === iid);
      if (!b || this.placed.has(iid) || eraIndex(b.era) > cap) continue;
      const spot = [...land].map(parseKey).filter((h) => cellsOf(h, b.fp).every(free)).sort((a, c) => gap(pos(a), at) - gap(pos(c), at))[0];
      if (spot && gap(pos(spot), at) < 2.5) put(iid, cellsOf(spot, b.fp));
    }
    const queue = BUILDINGS.filter((b) => eraIndex(b.era) <= cap && !this.placed.has(b.iid) && wanted(b));
    for (const b of queue) {
      if (taken.size > room * share) break;
      const home = this.quarters[QUARTER.get(b.iid)] ?? this.quarters.any;
      let best = null;
      for (const k of land) {
        const anchor = parseKey(k);
        const cells = cellsOf(anchor, b.fp);
        if (!cells.every(free)) continue;
        const mid = [0, 1].map((i) => cells.reduce((s, c) => s + pos(c)[i], 0) / cells.length);
        // at the path only now and then: the edge of the lanes belongs to the towers
        const edge = cells.filter((c) => hexNeighbors(c.q, c.r).some((n) => lanes.has(keyOf(n)))).length;
        const level = new Set(cells.map((c) => this.steep.has(keyOf(c)))).size > 1 || this.steep.has(keyOf(anchor)) ? 7 : 0;
        const score = gap(mid, home) + edge * 0.9 + level + hash(`${b.iid}${k}`) * 1.6;
        if (!best || score < best.score) best = { cells, score };
      }
      if (best) put(b.iid, best.cells);
    }
  }

  /**
   * @param {{m:number, era:string, share?:number, towers?:number, wanted?:(b:object)=>boolean}} o
   *   m: steps of the path kept (counted from the base); share: most hexes buildings may take;
   *   towers: how readily a hex at the path becomes a tower
   */
  stage({ m, era, share = 0.4, towers = 0.55, wanted = () => true }) {
    const { path: whole, anchor, zone } = this.world;
    const path = whole.slice(Math.max(0, whole.length - m - 1));
    const cap = eraIndex(era);
    const land = this.land(path, era);
    this.build(land, path, cap, share, wanted);

    const tiles = {};
    for (const k of land) tiles[k] = 'empty';
    for (const { q, r } of zone) tiles[hexKey(q, r)] = 'empty';
    tiles[keyOf(path[0])] = 'spawnpoint';
    const put = (iid, cells, anchorAt) => cells.forEach((c) => {
      tiles[keyOf(c)] = { type: 'building', iid, ...(keyOf(c) === keyOf(anchorAt) ? { anchor: true } : {}) };
    });
    put(`BASE_${era.toUpperCase()}`, cellsOf(anchor, BASES[era]), anchor);
    if (this.harbor && HARBORS[era]) {
      const [iid, fp] = HARBORS[era];
      put(iid, this.harbor.anchors[fp].cells, this.harbor.anchors[fp].anchor);
    }
    for (const [iid, cells] of this.placed) {
      const b = BUILDINGS.find((x) => x.iid === iid);
      if (!cells.every((c) => land.has(keyOf(c)))) continue;
      const [dq, dr] = FOOTPRINTS[b.fp][0];
      put(iid, cells, { q: cells[0].q - dq, r: cells[0].r - dr });
    }

    // First every free hex beside the path is a tower, then clearings open where the path stays the same
    const lane = new Map(path.map((c, i) => [keyOf(c), i]));
    const open = [];
    for (const k of land) {
      if (tiles[k] !== 'empty' || lane.has(k) || this.zone.has(k)) continue;
      const beside = hexNeighbors(...Object.values(parseKey(k))).map((n) => lane.get(keyOf(n))).filter((i) => i !== undefined);
      const bend = beside.length ? Math.max(...beside.map((i) => bendAt(path, i))) : 0;
      tiles[k] = this.tower(k, cap);
      const keep = beside.length ? towers + bend * 0.55 : 0.12;
      if (this.steep.has(k)) open.push({ k, order: -1 }); // slopes stay green: buildings there need tall plinths
      else if (hash(`${k}:open`) > keep) open.push({ k, order: hash(`${k}:order`) });
    }
    for (const { k } of open.sort((a, b) => a.order - b.order)) {
      const kind = tiles[k];
      tiles[k] = 'empty';
      if (!pathHolds(tiles, [...path, anchor])) tiles[k] = kind;
    }
    if (!pathHolds(tiles, [...path, anchor])) {
      const found = findPath(tiles);
      const want = [...path, anchor].map(keyOf);
      const off = found?.map(([q, r]) => hexKey(q, r)).findIndex((k, i) => k !== want[i]);
      throw new Error(`${this.world.name} m=${m} ${era}: the search ${found ? `leaves the maze at step ${off} (${want[off]} → ${found[off]})` : 'finds no path'}`);
    }
    return { era, m, tiles, path: [...path, anchor].map((c) => [c.q, c.r]) };
  }
}

const count = (tiles) => {
  const n = { empty: 0, tower: 0, building: 0 };
  for (const v of Object.values(tiles)) {
    if (v === 'empty') n.empty++;
    else if (typeof v === 'string' && v !== 'spawnpoint') n.tower++;
    else if (typeof v === 'object') n.building++;
  }
  return n;
};

function write(name, town, stages) {
  const { terrain, path, bridge, approach } = town.world;
  const h = town.harbor;
  const data = {
    _source: `promo/tools/build_maps.mjs: ${name}`,
    tiles: stages[0].tiles,
    path: stages[0].path,
    stages,
    harbor: h && Object.fromEntries(Object.entries(HARBORS).map(([era, [iid, fp]]) => [era, { iid, anchor: keyOf(h.anchors[fp].anchor), cells: h.anchors[fp].cells.map(keyOf) }])),
    harborSite: h?.site.map(keyOf),
    bridge,
    approach,
    terrain,
  };
  const text = JSON.stringify(data);
  writeFileSync(`${OUT}/${name}.json`, `${text}\n`);
  console.log(`${name}: ${(text.length / 1024).toFixed(0)} KB, maze`, JSON.stringify(pathStats(path)), h ? `harbor at ${h.site.map(keyOf).join(' ')} docks ${JSON.stringify(h.docks)}` : '');
  stages.forEach((s, i) => console.log(`  [${i}] ${s.era} m=${s.m}: ${Object.keys(s.tiles).length} hexes`, JSON.stringify(count(s.tiles))));
}

// ── The two maps ─────────────────────────────────────────

const valley = new Town(buildWorld('valley'), {
  harbor: [10, 2], castle: [-1, -8], craft: [-13, 4], learning: [-9, -5], gate: [1, 13], any: [2, 7],
}, [
  { iid: 'FIRE_PLACE', at: [1.5, -6.06] }, { iid: 'MAIN_HOUSE', at: [0, -6.93] }, { iid: 'STONE_CIRCLE', at: [3, -5.2] },
  { iid: 'CATHEDRAL', at: [9, 1.7] }, { iid: 'CASTLE', at: [-4.5, -11.3] },
]);
const growth = [
  { m: 6, era: 'stone' }, { m: 10, era: 'stone' }, { m: 15, era: 'neolithic' }, { m: 23, era: 'bronze' },
  { m: 31, era: 'iron' }, { m: 37, era: 'iron' }, { m: 53, era: 'medieval' }, { m: 68, era: 'medieval' },
].map((s) => valley.stage(s));
const future = valley.stage({ m: 999, era: 'future', share: 0.56, towers: 0.62, wanted: (b) => !['renaissance'].includes(b.era) || ['CATHEDRAL', 'UNIVERSITY', 'PARLIAMENT', 'BANK'].includes(b.iid) });
write('promo-valley', valley, [...growth, future]);

const fortress = new Town(buildWorld('fortress'), {
  harbor: [12, 0], castle: [2, -9], craft: [-14, 4], learning: [-9, -4], gate: [4, 14], any: [2, 6],
}, [{ iid: 'CASTLE', at: [4, -6] }, { iid: 'CATHEDRAL', at: [-9, -9] }, { iid: 'BOTANIC_GARDENS', at: [6, 0] }]);
const armed = fortress.stage({ m: 999, era: 'medieval', share: 0.45, towers: 0.6 });
// before: the towers of the front lanes are still missing
const lanes = armed.path;
const late = Object.entries(armed.tiles).filter(([k, v]) => typeof v === 'string' && !['empty', 'spawnpoint'].includes(v)
  && lanes.slice(8, 52).some(([q, r]) => hexDisk(q, r, 1).some((h) => keyOf(h) === k)) && hash(`${k}:late`) < 0.5).map(([k]) => k);
const before = { ...armed, tiles: { ...armed.tiles } };
const steps = armed.path.map(([q, r]) => ({ q, r }));
for (const k of late) {
  before.tiles[k] = 'empty';
  if (!pathHolds(before.tiles, steps)) before.tiles[k] = armed.tiles[k];
}
write('promo-fortress', fortress, [before, armed]);
