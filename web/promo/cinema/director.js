/**
 * Director: scene control for shots — maps, eras, marching critters, model
 * preloading and positions of things on the map.
 *
 * Coordinates: world units, one hex has circumradius 1, y is up. The tile surface lies at
 * TILE_TOP (0.30) plus the height of the land there: every position helper below includes it.
 */

import * as THREE from 'three';
import { groundHeight } from '/js/world/scene/ground.js';
import { critterHexPos, hexKey, hexToPixel } from '/js/lib/hex.js';
import { buildingFit, placedBuildings } from '/js/world/rules/placement_rules.js';
import { harborsOn } from '/js/world/rules/harbor_rules.js';
import { wallLayoutFor } from '/js/world/rules/wall_rules.js';
import { _ERA_COLORS } from '/js/lib/era_data.js';
import { state as store } from '/js/state.js';
import { findPath } from '/promo/tools/map_tools.mjs';
import { Approach } from './approach.js';
import { BattleSim } from './battle_sim.js';
import { Column } from './column.js';
import { rail } from './rail.js';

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
/** World position on the ground of a hex (fractional q, r allowed), y above the tile surface. */
const onGround = (q, r, y = 0) => {
  const p = hexToPixel(q, r, 1);
  return new THREE.Vector3(p.x, TILE_TOP + groundHeight(p.x, p.y) + y, p.y);
};

export class Director {
  /** @param {object} app  window.__world */
  constructor(app) {
    this.app = app;
    this.state = app.state;
    this.catalog = store.items?.catalog || {};
    /** Name of the map fixture the page was opened with. */
    this.map = new URLSearchParams(location.search).get('harness');
    this._maps = {};
    // the tiles of that fixture (void tiles are drawn by the map state, not part of the map)
    this.tiles = Object.fromEntries([...app.state.tiles].filter(([, t]) => t.type !== 'void'));
    this.path = [...app.state.path];
    /** Shot time in seconds (the runtime sets it every frame, 0 while a shot is prepared). */
    this.time = 0;
    this._marches = [];
    this._nextCid = 700000;
    this._stopTicker = null;
    /** @type {BattleSim|null} */
    this.battle = null;
    // The empire on screen belongs to the shot: the server's answers about the promo account would
    // take away its wall and era again
    store.setSummary = () => {};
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

  /** Content of a map fixture (tools/fixtures/maps/<name>.json), by default the one the page shows. */
  async fixture(name = this.map) {
    this._maps[name] ??= await (await fetch(`/tools/fixtures/maps/${name}.json`)).json();
    return this._maps[name];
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
   * (tiles of the old footprint that the new one does not need turn into empty ground), wall and harbor follow.
   * The harbor needs the map file: await fixture() first.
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
    // the harbor of that era on the same stretch of shore
    const { harbor, harborSite } = this._maps[this.map] ?? {};
    if (harbor?.[era] && harborSite.every((k) => k in tiles)) {
      for (const k of harborSite) tiles[k] = 'empty';
      const { iid, anchor: dock, cells } = harbor[era];
      for (const k of cells) tiles[k] = { type: 'building', iid, ...(k === dock ? { anchor: true } : {}) };
    }
    this.app.structures.setEra(era, _ERA_COLORS[era]);
    this.era = era;
    this.setTiles(tiles, this.path || null);
  }

  /** Show growth stage `index` of the map (negative: counted from the last). */
  async stage(index) {
    const st = (await this.stages()).at(index);
    this.path = st.path.map(([q, r]) => ({ q, r }));
    this.era = st.era;
    this.app.structures.setEra(st.era, _ERA_COLORS[st.era]);
    this.setTiles(st.tiles, st.path);
    return st;
  }

  /** All growth stages of the map. */
  async stages() {
    return (await this.fixture()).stages;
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
    return this.at(x / n, z / n);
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
  async newTowers(i) {
    const st = await this.stages();
    const before = i > 0 ? st[i - 1].tiles : {};
    const isTower = (v) => typeof v === 'string' && !['empty', 'spawnpoint', 'castle', 'void', 'portal', 'wall'].includes(v);
    return Object.entries(st[i].tiles).filter(([k, v]) => isTower(v) && before[k] !== v).map(([k]) => k);
  }

  /** Iids of buildings that stage `i` has and stage `i-1` does not. */
  async newBuildings(i) {
    const st = await this.stages();
    const had = new Set(Object.values(i > 0 ? st[i - 1].tiles : {}).filter((v) => v?.iid).map((v) => v.iid));
    return [...new Set(Object.values(st[i].tiles).filter((v) => v?.iid && !String(v.iid).startsWith('BASE_') && !had.has(v.iid)).map((v) => v.iid))];
  }

  /** Visit the stages from..to once in real time so all models are loaded before the clock freezes. */
  async warmStages(from = 0, to = Infinity) {
    const st = await this.stages();
    for (let i = from; i <= Math.min(to, st.length - 1); i++) {
      await this.stage(i);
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

  /** World position of a hex at height y above the ground there. */
  hex(q, r, y = 0) {
    return arr(onGround(q, r, y));
  }

  /** World position [x, y, z] at height h above the ground at (x, z). */
  at(x, z, h = 0) {
    return [x, TILE_TOP + groundHeight(x, z) + h, z];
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
    const cells = placed.footprint.map(({ dq, dr }) => onGround(placed.anchor.q + dq, placed.anchor.r + dr));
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
        const outside = onGround(path[i - 1].q, path[i - 1].r);
        const inside = onGround(path[i].q, path[i].r);
        b.gate = {
          pos: arr(outside.clone().add(inside).multiplyScalar(0.5)),
          inside: arr(inside),
          outside: arr(outside),
          out: arr(outside.clone().sub(inside).setY(0).normalize()),
        };
        break;
      }
    }
    return b;
  }

  /**
   * The gate in the city wall (at the spawnpoint): {pos, out, side}: middle of the doorway on the ground, unit
   * vector out of the city, unit vector to the right when looking out.
   */
  cityGate() {
    const { tiles, terrain } = this.state;
    const gate = wallLayoutFor(tiles, terrain, harborsOn(tiles, this.catalog, terrain)).gates[0];
    if (!gate) return null;
    const out = [Math.sin(gate.yaw), 0, Math.cos(gate.yaw)];
    const reach = Math.sqrt(3) / 2; // the wall line lies on the edge of the hex
    return { pos: this.at(gate.x + out[0] * reach, gate.z + out[2] * reach), out, side: [-out[2], 0, out[0]], chord: gate.chord };
  }

  /** Point `forward` in front of the city gate (negative: inside), `side` to the right, h above the ground. */
  atGate(forward, side = 0, h = 0) {
    const g = this.cityGate();
    return this.at(g.pos[0] + g.out[0] * forward + g.side[0] * side, g.pos[2] + g.out[2] * forward + g.side[2] * side, h);
  }

  /** World position on the critter path at progress u (0 = spawnpoint, 1 = castle). */
  along(u, y = 0) {
    const p = critterHexPos(this.state.path, THREE.MathUtils.clamp(u, 0, 1));
    return arr(onGround(p.q, p.r, y));
  }

  /** Camera rail ahead of a critter on the path, clear of all towers and buildings (see rail.js). */
  rail(options) {
    const flat = ({ q, r }) => { const [x, , z] = this.hex(q, r); return [x, z]; };
    const lane = new Set(this.state.path.map((s) => hexKey(s.q, s.r)));
    const blocks = Object.entries(this.tiles).filter(([k, v]) => !lane.has(k) && !['empty', 'spawnpoint'].includes(v)).map(([k]) => {
      const [q, r] = k.split(',').map(Number);
      return flat({ q, r });
    });
    return rail(this.state.path.map(flat), blocks, options);
  }

  /** Progress (0..1) of path step i. */
  stepProgress(i) {
    return i / Math.max(1, this.state.path.length - 1);
  }

  // ── Marching critters ────────────────────────────────────

  /**
   * A column of critters walking the path (no combat).
   * @param {object} o  see Column
   */
  march(o) {
    const length = this.state.path.length - 1;
    if (length < 1) throw new Error('no path to march on');
    const m = new Column(o, length, this._nextCid);
    this._nextCid += o.count + 10;
    this._marches.push(m);
    this.app.battleCtl.battle.paused = true; // until the first frame of the shot
    if (!this._stopTicker) this._stopTicker = this.app.world.addTicker(() => this._marchFrame());
    this._marchFrame();
    return m;
  }

  _marchFrame() {
    if (this.time > 0) this.app.battleCtl.battle.paused = false;
    const parts = this._marches.map((m) => m.at(this.time));
    this.app.battleCtl.handleMessage({
      type: 'battle_update', elapsed_ms: this.time * 1000,
      new_critters: parts.flatMap((p) => p.new_critters), removed_critters: parts.flatMap((p) => p.removed_critters),
    });
  }

  /**
   * A column that comes from outside through the city gate and on along the path (see approach.js).
   * @param {object} column  see Column; `lead` counts from the far end of the way
   * @param {{points:number[][], bridge?:object}} [way]  default: the way of the map file, over the bridge
   */
  async approach(column, way = null) {
    const { approach, bridge } = await this.fixture();
    const spot = ({ q, r }) => { const [x, , z] = this.hex(q, r); return [x, z]; };
    const over = () => ({ points: [...approach, spot(bridge), spot(bridge.near)], bridge });
    this.outside = new Approach(this.app, this, way ?? over(), column);
    return this.outside;
  }
}
