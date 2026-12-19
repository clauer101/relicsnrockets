#!/usr/bin/env node
/**
 * Generates the promo maps: one serpentine maze whose end carries the era base,
 * in several growth stages.
 *
 *   promo-small.json    first stage: stone age, a handful of tiles (shots S01–S03)
 *   promo-growth.json   growth snapshots stone → medieval for the time-lapse (S04, S07)
 *   promo-late.json     the big base: modern/future towers and many buildings (S10–S18)
 *
 * The maze: a hexagon of radius R. Corridor rows run along q; the rows between
 * them are tower walls. The spawnpoint sits outside the hexagon at the start of
 * the first corridor, the base (5-tile footprint at most) outside the end of the last one.
 * Growth stages cut the path from the base end: a stage keeps the last `m` corridor
 * tiles, puts the spawnpoint in front of them and draws only the neighborhood of that stretch.
 *
 * Usage: node web/promo/tools/build_maps.mjs
 */

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { findPath } from './map_tools.mjs';

const ROOT = new URL('../../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const OUT = `${ROOT}/web/tools/fixtures/maps`;

const R = 5; // maze radius
const key = (q, r) => `${q},${r}`;
const dist = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[0] + a[1] - b[0] - b[1]));
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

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
  stone: ['BASE_STONE', 'single'], neolithic: ['BASE_NEOLITHIC', 'single'], bronze: ['BASE_BRONZE', '2-strip'],
  iron: ['BASE_IRON', '2-strip'], medieval: ['BASE_MEDIEVAL', '3-triangle'], renaissance: ['BASE_RENAISSANCE', '3-triangle'],
  industrial: ['BASE_INDUSTRIAL', '4-block'], modern: ['BASE_MODERN', '4-block'], future: ['BASE_FUTURE', '5-triangle'],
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

/** Buildings with a model, by era: [{iid, fp}] in the order of buildings.yaml. */
function loadBuildings() {
  const lines = readFileSync(`${ROOT}/python_server/config/buildings.yaml`, 'utf8').split(/\r?\n/);
  const have = new Set(readdirSync(`${ROOT}/web/assets/3d_high/buildings`).map((f) => f.replace('.glb', '').toUpperCase()));
  const list = [];
  let cur = null;
  for (const l of lines) {
    let m = /^([A-Z][A-Z0-9_]+):\s*$/.exec(l);
    if (m) { cur = { iid: m[1], era: null, fp: 'single' }; list.push(cur); continue; }
    if (!cur) continue;
    if ((m = /^ {2}era: (\S+)/.exec(l))) cur.era = m[1];
    if ((m = /^ {2}footprint: (\S+)/.exec(l))) cur.fp = m[1];
  }
  return list.filter((b) => b.era && !b.iid.startsWith('BASE_') && have.has(b.iid) && FOOTPRINTS[b.fp]);
}
const BUILDINGS = loadBuildings();
const eraIndex = (e) => ERAS.indexOf(e);

// ── Maze layout ──────────────────────────────────────────

/** Corridor tiles in walking order (spawn side first, base side last). */
function corridor() {
  const rows = [];
  for (let r = -(R - 1); r <= R - 1; r += 2) rows.push(r);
  const lo = (r) => Math.max(-R, -r - R);
  const hi = (r) => Math.min(R, -r + R);
  const path = [];
  rows.forEach((r, i) => {
    const forward = i % 2 === 0;
    if (forward) for (let q = lo(r); q <= hi(r); q++) path.push([q, r]);
    else for (let q = hi(r); q >= lo(r); q--) path.push([q, r]);
    if (i < rows.length - 1) {
      // connector in the wall row between this row and the next
      const here = path[path.length - 1];
      const next = forward ? [hi(r + 2), r + 2] : [lo(r + 2), r + 2];
      const c = [here, next].map(([q]) => q);
      const cands = [[here[0], r + 1], [here[0] - 1, r + 1]].filter((a) => dist(a, next) === 1);
      path.push(cands[0] ?? [c[0], r + 1]);
    }
  });
  return path;
}

const CORRIDOR = corridor();
const END = CORRIDOR[CORRIDOR.length - 1];
const START = CORRIDOR[0];
const ANCHOR = [END[0] + 1, END[1]]; // west-most tile of the base footprint, directly after the corridor end
const SPAWN = [START[0] - 1, START[1]];
const CORR_SET = new Set(CORRIDOR.map(([q, r]) => key(q, r)));
const BASE_ZONE = new Set(FOOTPRINTS['5-triangle'].map(([dq, dr]) => key(ANCHOR[0] + dq, ANCHOR[1] + dr)));

/** All tiles of the final layout that are not corridor, base or spawn. */
function fillTiles() {
  const out = [];
  for (let q = -R - 3; q <= R + 3; q++) {
    for (let r = -R - 3; r <= R + 3; r++) {
      const d = dist([q, r], [0, 0]);
      const k = key(q, r);
      if (d > R + 2 || CORR_SET.has(k) || BASE_ZONE.has(k) || k === key(...SPAWN)) continue;
      out.push([q, r, d]);
    }
  }
  return out;
}

/** Position along the corridor (0..1) of the corridor tile closest to a tile. */
function rankOf(q, r) {
  let best = 0;
  let bd = 99;
  CORRIDOR.forEach((c, i) => {
    const d = dist(c, [q, r]);
    if (d < bd) { bd = d; best = i; }
  });
  return best / (CORRIDOR.length - 1);
}

// ── Stages ───────────────────────────────────────────────

/**
 * One stage of the map.
 * @param {{m:number, era:string, towerEra?:string, keepBuildings?:number}} o
 *   m: corridor tiles kept (counted from the base end); era: base and building era cap;
 *   towerEra: highest tower era (default = era)
 */
function stage({ m, era, towerEra = era }) {
  const tiles = {};
  const corr = CORRIDOR.slice(CORRIDOR.length - m);
  const reach = new Set(corr.map(([q, r]) => key(q, r)));
  const spawn = m >= CORRIDOR.length ? SPAWN : CORRIDOR[CORRIDOR.length - m - 1];
  for (const [q, r] of corr) tiles[key(q, r)] = 'empty';
  tiles[key(...spawn)] = 'spawnpoint';

  // base: the footprint of this era; the rest of the zone stays empty ground
  const [baseIid, fp] = BASES[era];
  for (const k of BASE_ZONE) tiles[k] = 'empty';
  FOOTPRINTS[fp].forEach(([dq, dr], i) => {
    tiles[key(ANCHOR[0] + dq, ANCHOR[1] + dr)] = { type: 'building', iid: baseIid, ...(i === 0 ? { anchor: true } : {}) };
  });

  const cap = eraIndex(towerEra);
  const buildingCap = eraIndex(era);
  const near = (q, r, n) => corr.some((c) => dist(c, [q, r]) <= n) || dist(ANCHOR, [q, r]) <= n + 1;
  const fill = fillTiles().filter(([q, r]) => !tiles[key(q, r)]);
  const used = new Set(Object.keys(tiles));
  let towerNo = 0;
  let bi = 0;
  // the game holds each building once (tiles of one iid form one footprint), so every iid is placed at most once
  const blist = BUILDINGS.filter((b) => eraIndex(b.era) <= buildingCap);
  const placedIids = new Set();

  // walls first (tiles adjacent to the corridor), then buildings further out
  for (const [q, r, d] of fill.sort((a, b) => a[2] - b[2])) {
    const k = key(q, r);
    if (used.has(k)) continue;
    const adjacent = corr.some((c) => dist(c, [q, r]) === 1) || dist(ANCHOR, [q, r]) === 1;
    if (adjacent) {
      // towers: older kinds near the spawn, the newest near the base
      const rank = rankOf(q, r);
      const eraI = Math.min(cap, Math.round(cap * (0.25 + 0.75 * rank)));
      const pool = TOWERS[ERAS[eraI]];
      tiles[k] = pool[towerNo++ % pool.length];
      used.add(k);
    }
  }
  for (const [q, r] of fill) {
    const k = key(q, r);
    if (used.has(k) || !near(q, r, 3)) continue;
    // next building whose whole footprint is free
    for (let tries = 0; tries < blist.length; tries++) {
      const b = blist[(bi + tries) % blist.length];
      if (placedIids.has(b.iid)) continue;
      const cells = FOOTPRINTS[b.fp].map(([dq, dr]) => [q + dq, r + dr]);
      if (cells.every(([cq, cr]) => !used.has(key(cq, cr)) && !BASE_ZONE.has(key(cq, cr)) && dist([cq, cr], [0, 0]) <= R + 3)) {
        cells.forEach(([cq, cr], i) => {
          tiles[key(cq, cr)] = { type: 'building', iid: b.iid, ...(i === 0 ? { anchor: true } : {}) };
          used.add(key(cq, cr));
        });
        placedIids.add(b.iid);
        bi = (bi + tries + 1) % blist.length;
        break;
      }
    }
  }
  const path = findPath(tiles);
  if (!path) throw new Error(`stage m=${m} era=${era}: no path`);
  // walls enclose the corridor, so the BFS path is the corridor itself
  if (path.length !== corr.length + 2) console.warn(`  note: stage m=${m} path ${path.length - 1} steps, corridor ${corr.length}`);
  return { era, m, tiles, path };
}

function summary(name, s) {
  const kinds = {};
  for (const v of Object.values(s.tiles)) {
    const k = typeof v === 'string' ? v : v.iid;
    kinds[k] = (kinds[k] || 0) + 1;
  }
  console.log(`${name}: ${Object.keys(s.tiles).length} tiles, path ${s.path.length - 1} steps`);
  return kinds;
}

const write = (name, data) => writeFileSync(`${OUT}/${name}.json`, JSON.stringify(data, null, 1) + '\n');

const small = stage({ m: 6, era: 'stone' });
write('promo-small', { _source: 'promo/tools/build_maps.mjs: small stone-age start', tiles: small.tiles, path: small.path });
summary('promo-small', small);

const growth = [
  { m: 6, era: 'stone' }, { m: 9, era: 'stone' }, { m: 13, era: 'neolithic' }, { m: 18, era: 'bronze' },
  { m: 24, era: 'iron' }, { m: 30, era: 'iron' }, { m: 37, era: 'medieval' }, { m: 44, era: 'medieval' },
].map(stage);
write('promo-growth', { _source: 'promo/tools/build_maps.mjs: growth snapshots', stages: growth.map(({ era, m, tiles, path }) => ({ era, m, tiles, path })) });
growth.forEach((g, i) => summary(`  growth[${i}] m=${g.m} ${g.era}`, g));

const late = stage({ m: CORRIDOR.length, era: 'future' });
write('promo-late', { _source: 'promo/tools/build_maps.mjs: big future base', tiles: late.tiles, path: late.path, anchor: ANCHOR, spawn: SPAWN });
console.log(summary('promo-late', late));
console.log('corridor', CORRIDOR.length, 'tiles; base anchor', ANCHOR, 'spawn', SPAWN);
