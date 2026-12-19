/**
 * Director: scene control for shots — maps, eras, marching critters, model
 * preloading and positions of things on the map.
 *
 * Coordinates: world units, one hex has circumradius 1, y is up, tile
 * surface at y = 0.30 (TILE_TOP).
 */

import * as THREE from 'three';
import { hexToWorld } from '/js/world/scene/terrain.js';
import { critterHexPos, hexKey } from '/js/lib/hex.js';
import { buildingFit, placedBuildings } from '/js/world/rules/placement_rules.js';
import { _ERA_COLORS } from '/js/views/defense/era_data.js';
import { state as store } from '/js/state.js';
import { findPath } from '/promo/tools/map_tools.mjs';
import { BattleSim } from './battle_sim.js';

/** Footprints of the era bases (python_server/src/gameserver/models/footprints.py). */
const BASE_FOOTPRINT = {
  stone: [[0, 0]], neolithic: [[0, 0]], bronze: [[0, 0], [1, 0]], iron: [[0, 0], [1, 0]],
  medieval: [[0, 0], [1, 0], [0, 1]], renaissance: [[0, 0], [1, 0], [0, 1]],
  industrial: [[0, 0], [1, 0], [0, 1], [1, 1]], modern: [[0, 0], [1, 0], [0, 1], [1, 1]],
  future: [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]],
};

export const ERAS = ['stone', 'neolithic', 'bronze', 'iron', 'medieval', 'renaissance', 'industrial', 'modern', 'future'];
export const TILE_TOP = 0.3;

/** Wall level per era (python_server/config/buildings.yaml, placement: border). */
const WALL_BY_ERA = {
  stone: 'EARTH_WALL', neolithic: 'PALISADE', bronze: 'PALISADE', iron: 'PALISADE',
  medieval: 'CITY_WALLS', renaissance: 'CITY_WALLS',
  industrial: 'ELECTRIC_FENCE', modern: 'ELECTRIC_FENCE', future: 'ELECTRIC_FENCE',
};

const arr = (v) => [v.x, v.y, v.z];

export class Director {
  /** @param {object} app  window.__world */
  constructor(app) {
    this.app = app;
    this.state = app.state;
    this.catalog = store.items?.catalog || {};
    // the fixture the page was opened with (void tiles are drawn by the map state, not part of the map)
    this.tiles = Object.fromEntries([...app.state.tiles].filter(([, t]) => t.type !== 'void'));
    this.path = [...app.state.path];
    this._marches = [];
    this._nextCid = 700000;
    this._stopTicker = null;
    /** @type {BattleSim|null} */
    this.battle = null;
    // the fixture the page opened with gets its wall too
    this.applyWall();
    app.walls.sync();
  }

  /** Choreographed battle on the current map (see cinema/battle_sim.js); needs await for the catalog. */
  async startBattle(options) {
    this._catalog ??= await (await fetch('/promo/data/battle_catalog.json')).json();
    this.battle ??= new BattleSim(this.app, this, this._catalog);
    this.battle.start(options);
    return this.battle;
  }

  // ── Maps ─────────────────────────────────────────────────

  /** Load a fixture (name in tools/fixtures/maps, or {tiles, path}); the path is computed when missing. */
  async load(fixture) {
    const data = typeof fixture === 'string'
      ? await (await fetch(`/tools/fixtures/maps/${fixture}.json`)).json()
      : fixture;
    this.setTiles(data.tiles, data.path);
    return data;
  }

  /** Replace all tiles (fixture format); the path is computed with the server's BFS when not given. */
  setTiles(tiles, path = null) {
    this.tiles = { ...tiles };
    this.applyWall();
    const p = path || findPath(this.tiles) || [];
    this.path = p.map((s) => (Array.isArray(s) ? { q: s[0], r: s[1] } : s));
    this.state.setFromServer({ tiles: this.tiles, path: p });
  }

  /**
   * The game draws one wall level around the whole empire outline (everything but the spawnpoint edges) as soon as
   * the summary lists a finished wall building. Pick the level that matches the era; `wall: false` on the
   * Director turns it off.
   */
  applyWall() {
    // the era of the map: the shot's own setting, else the era base standing on it
    const base = Object.values(this.tiles).map((t) => String(t?.iid || '')).find((i) => i.startsWith('BASE_'));
    const era = this.era || base?.slice(5).toLowerCase() || 'stone';
    const level = WALL_BY_ERA[era];
    const buildings = { ...(store.summary.buildings || {}) };
    for (const iid of new Set(Object.values(WALL_BY_ERA))) delete buildings[iid];
    if (this.wall !== false && level) buildings[level] = 0;
    store.summary.buildings = buildings;
  }

  /** Change single tiles: {"q,r": value | null (= empty)} and recompute the path. */
  changeTiles(changes) {
    const tiles = { ...this.tiles };
    for (const [k, v] of Object.entries(changes)) tiles[k] = v ?? 'empty';
    this.setTiles(tiles);
  }

  /**
   * Switch the era: the era base becomes BASE_<ERA> with that era's footprint, anchored where the old base was
   * (tiles of the old footprint that the new one does not need turn into empty ground).
   */
  setEra(era) {
    const tiles = { ...this.tiles };
    let anchor = null;
    for (const [k, v] of Object.entries(tiles)) {
      if (typeof v === 'object' && v.type === 'building' && String(v.iid).startsWith('BASE_')) {
        if (v.anchor) anchor = k.split(',').map(Number);
        tiles[k] = 'empty';
      }
    }
    if (!anchor) throw new Error('map has no era base');
    BASE_FOOTPRINT[era].forEach(([dq, dr], i) => {
      tiles[hexKey(anchor[0] + dq, anchor[1] + dr)] = { type: 'building', iid: `BASE_${era.toUpperCase()}`, ...(i === 0 ? { anchor: true } : {}) };
    });
    this.app.structures.setEra(era, _ERA_COLORS[era]);
    this.era = era;
    this.setTiles(tiles, this.path || null);
  }

  /** Show stage `index` of a growth fixture (promo-growth.json). */
  async stage(index, file = 'promo-growth') {
    this._stages ??= {};
    this._stages[file] ??= (await (await fetch(`/tools/fixtures/maps/${file}.json`)).json()).stages;
    const st = this._stages[file][index];
    this.path = st.path.map(([q, r]) => ({ q, r }));
    this.era = st.era;
    this.app.structures.setEra(st.era, _ERA_COLORS[st.era]);
    this.setTiles(st.tiles, st.path);
    return st;
  }

  /** All stages of a growth fixture. */
  async stages(file = 'promo-growth') {
    this._stages ??= {};
    this._stages[file] ??= (await (await fetch(`/tools/fixtures/maps/${file}.json`)).json()).stages;
    return this._stages[file];
  }

  /** Centroid of all map tiles in world coordinates [x, y, z]. */
  mapCenter() {
    let x = 0;
    let z = 0;
    let n = 0;
    for (const k of Object.keys(this.tiles)) {
      const [q, r] = k.split(',').map(Number);
      const p = this.hex(q, r);
      x += p[0];
      z += p[2];
      n++;
    }
    return [x / n, TILE_TOP, z / n];
  }

  /** Tower tile key ("q,r") closest to the path at progress u, optionally of one iid. */
  towerNear(u, iid = null) {
    const at = this.along(u);
    let best = null;
    let bd = 1e9;
    for (const [k, v] of Object.entries(this.tiles)) {
      const type = typeof v === 'string' ? v : v.type;
      if (['empty', 'spawnpoint', 'castle', 'void', 'portal', 'wall', 'building'].includes(type) || (iid && type !== iid)) continue;
      const [q, r] = k.split(',').map(Number);
      const p = this.hex(q, r);
      const d = Math.hypot(p[0] - at[0], p[2] - at[2]);
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }

  /** Tower tiles ("q,r") that stage `i` has and stage `i-1` does not. */
  async newTowers(i, file = 'promo-growth') {
    const st = await this.stages(file);
    const before = i > 0 ? st[i - 1].tiles : {};
    const isTower = (v) => typeof v === 'string' && !['empty', 'spawnpoint', 'castle', 'void', 'portal', 'wall'].includes(v);
    return Object.entries(st[i].tiles).filter(([k, v]) => isTower(v) && before[k] !== v).map(([k]) => k);
  }

  /** Iids of buildings that stage `i` has and stage `i-1` does not. */
  async newBuildings(i, file = 'promo-growth') {
    const st = await this.stages(file);
    const had = new Set(Object.values(i > 0 ? st[i - 1].tiles : {}).filter((v) => v?.iid).map((v) => v.iid));
    return [...new Set(Object.values(st[i].tiles).filter((v) => v?.iid && !String(v.iid).startsWith('BASE_') && !had.has(v.iid)).map((v) => v.iid))];
  }

  /** Visit every stage once in real time so all models are loaded before the clock freezes. */
  async warmStages(file = 'promo-growth') {
    const st = await this.stages(file);
    for (let i = 0; i < st.length; i++) {
      await this.stage(i, file);
      await new Promise((r) => setTimeout(r, 150));
      await this.settle();
    }
  }

  /** Grow a building in from the ground, u in [0, 1] (use from update()). */
  popBuilding(iid, u) {
    const item = this.app.buildings._items.get(iid);
    if (!item) return;
    const e = u <= 0 ? 0.0001 : u >= 1 ? 1 : 1 - (1 - u) ** 3;
    item.object.scale.setScalar(Math.max(0.0001, e));
    item.object.visible = u > 0;
    this.app.world.requestRender();
  }

  /** Expanding dust ring on a hex, u in [0, 1]; removed at u >= 1. */
  dust(key, u, { radius = 1.1 } = {}) {
    this._dust ??= new Map();
    let ring = this._dust.get(key);
    if (u >= 1 || u <= 0) {
      if (ring) { this.app.world.scene.remove(ring); ring.geometry.dispose(); ring.material.dispose(); this._dust.delete(key); }
      return;
    }
    if (!ring) {
      const [q, r] = key.split(',').map(Number);
      ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 1, 40), new THREE.MeshBasicMaterial({ color: 0xcdb892, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(...this.hex(q, r, 0.04));
      ring.renderOrder = 5;
      this.app.world.scene.add(ring);
      this._dust.set(key, ring);
    }
    ring.scale.setScalar(0.4 + (radius - 0.4) * (1 - (1 - u) ** 2));
    ring.material.opacity = 0.55 * (1 - u) ** 1.5;
  }

  /** Scale a tower in or out, u in [0, 1] (0 = gone, overshoot at the end); use from a shot's update(). */
  pop(key, u) {
    const item = this.app.structures._items.get(key);
    if (!item?.object) return;
    const c1 = 1.9;
    const c3 = c1 + 1;
    const e = u <= 0 ? 0.0001 : u >= 1 ? 1 : 1 + c3 * (u - 1) ** 3 + c1 * (u - 1) ** 2; // easeOutBack
    item.object.scale.setScalar(Math.max(0.0001, e));
    item.object.visible = u > 0;
    if (item.batch) this.app.structures._batches.markDirty(item.batch);
    this.app.world.requestRender();
  }

  // ── Models ───────────────────────────────────────────────

  /** Load the models of tower/critter iids and of the era bases, before time is frozen. */
  async preload({ critters = [], towers = [], eras = [] } = {}) {
    const models = this.app.models;
    const jobs = [];
    for (const iid of critters) {
      const m = this.catalog[iid]?.model;
      if (m) jobs.push(models.get(m, 'critter'));
    }
    for (const iid of towers) {
      const m = this.catalog[iid]?.model;
      if (m) jobs.push(models.get(m, 'structure', this.catalog[iid].scale_factor ?? 1));
    }
    const base = this.base();
    for (const era of eras) {
      const m = this.catalog[`BASE_${era.toUpperCase()}`]?.model;
      if (m) jobs.push(models.get(m, 'building', 1, buildingFit(base?.footprint || [{ dq: 0, dr: 0 }])));
    }
    await Promise.allSettled(jobs);
  }

  /** Resolve when every tower and building shows its model (real time; before freezing). */
  async settle(timeoutMs = 120000) {
    const t0 = performance.now();
    for (;;) {
      const s = this.app.structures.stats();
      // a building shows its model once attachBuildingModel() has set userData.model
      const buildingsBusy = [...this.app.buildings._items.values()].some((b) => !b.object.userData.model);
      if (s.placeholders === 0 && !buildingsBusy) return;
      if (performance.now() - t0 > timeoutMs) throw new Error(`models not loaded: ${JSON.stringify(s)}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  // ── Positions ────────────────────────────────────────────

  /** World position of a hex at height y above the tile surface. */
  hex(q, r, y = 0) {
    return arr(hexToWorld(q, r, TILE_TOP + y));
  }

  /** Keys of all tiles with a tower of this iid. */
  towers(iid) {
    return Object.entries(this.tiles).filter(([, v]) => (typeof v === 'string' ? v : v.type) === iid).map(([k]) => k);
  }

  /** Position of the first tower of an iid (or of a "q,r" key), y above the tile. */
  tower(iidOrKey, y = 0) {
    const key = iidOrKey.includes(',') ? iidOrKey : this.towers(iidOrKey)[0];
    if (!key) throw new Error(`no tower ${iidOrKey}`);
    const [q, r] = key.split(',').map(Number);
    return this.hex(q, r, y);
  }

  /** Placed building: {iid, anchor, footprint, center:[x,y,z]} (center = middle of its tiles). */
  building(iid) {
    const placed = placedBuildings(this.state.tiles).get(iid);
    if (!placed) return null;
    const cells = placed.footprint.map(({ dq, dr }) => hexToWorld(placed.anchor.q + dq, placed.anchor.r + dr, TILE_TOP));
    const center = cells.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(cells.length);
    return { iid, anchor: placed.anchor, footprint: placed.footprint, cells: cells.map(arr), center: arr(center) };
  }

  /** The era base with its gate: {iid, center, gate:{pos, out}} — out points from the gate away from the base. */
  base() {
    const iid = [...placedBuildings(this.state.tiles).keys()].find((k) => k.startsWith('BASE_'));
    if (!iid) return null;
    const b = this.building(iid);
    const own = new Set(b.footprint.map(({ dq, dr }) => hexKey(b.anchor.q + dq, b.anchor.r + dr)));
    const path = this.state.path;
    for (let i = 1; i < path.length; i++) {
      if (own.has(hexKey(path[i].q, path[i].r)) && !own.has(hexKey(path[i - 1].q, path[i - 1].r))) {
        const outside = hexToWorld(path[i - 1].q, path[i - 1].r, TILE_TOP);
        const inside = hexToWorld(path[i].q, path[i].r, TILE_TOP);
        b.gate = {
          pos: arr(outside.clone().add(inside).multiplyScalar(0.5)),
          inside: arr(inside),
          outside: arr(outside),
          out: arr(outside.clone().sub(inside).normalize()),
        };
        break;
      }
    }
    return b;
  }

  /** World position on the critter path at progress u (0 = spawnpoint, 1 = castle). */
  along(u, y = 0) {
    const p = critterHexPos(this.state.path, THREE.MathUtils.clamp(u, 0, 1));
    return arr(hexToWorld(p.q, p.r, TILE_TOP + y));
  }

  /** Progress (0..1) of path step i. */
  stepProgress(i) {
    return i / Math.max(1, this.state.path.length - 1);
  }

  // ── Marching critters ────────────────────────────────────

  /**
   * A column of critters walking the path (no combat). Positions follow the
   * virtual clock, so recordings are frame-exact.
   * @param {{iids:string[], count:number, spacing?:number, speed?:number, lead?:number, scale?:number}} o
   *   spacing: path steps between critters; speed: path steps per second;
   *   lead: path steps the first critter has already walked at the start
   */
  march({ iids, count, spacing = 0.9, speed = 1.0, lead = 0, scale = 1 }) {
    const pathLength = this.state.path.length - 1;
    if (pathLength < 1) throw new Error('no path to march on');
    const m = { iids, count, spacing, speed, lead, scale, start: performance.now(), cid0: this._nextCid, spawned: new Set() };
    this._nextCid += count + 10;
    this._marches.push(m);
    if (!this._stopTicker) this._stopTicker = this.app.world.addTicker(() => this._marchFrame());
    this._marchFrame();
    return m;
  }

  stopMarches() {
    this._marches = [];
    this.app.battleCtl.handleMessage({ type: 'battle_update', critters: [], new_critters: [], shots: [] });
  }

  _marchFrame() {
    const pathLength = this.state.path.length - 1;
    const now = performance.now();
    const fresh = [];
    const moving = [];
    for (const m of this._marches) {
      const walked = m.lead + ((now - m.start) / 1000) * m.speed;
      for (let i = 0; i < m.count; i++) {
        // the battle renderer never runs ahead of path_progress: send a little ahead and let it glide
        const steps = walked + 0.35 * m.speed - i * m.spacing;
        if (steps < 0) continue;
        const progress = steps / pathLength;
        if (progress >= 1) continue;
        const cid = m.cid0 + i;
        if (m.spawned.has(cid)) {
          moving.push({ cid, health: 10, path_progress: progress });
        } else {
          // first sighting: start where it is now; the next frame's update lets it glide on
          m.spawned.add(cid);
          const here = Math.max(0, (walked - i * m.spacing) / pathLength);
          fresh.push({
            cid, health: 10, path_progress: here, iid: m.iids[i % m.iids.length],
            max_health: 10, speed: m.speed, path_length: pathLength, scale: m.scale,
          });
        }
      }
    }
    this.app.battleCtl.handleMessage({ type: 'battle_update', new_critters: fresh, critters: moving });
  }
}
