/**
 * Single source of truth for what the 3D map shows.
 *
 * Scene layers subscribe to change events and read from here; controllers
 * (editor, battle, …) write through the setters. No rendering code.
 *
 * Events: 'tiles' (tile set or a tile changed), 'path' (own path changed),
 * 'fog' (vision rings, neighbor tiles or enemy paths changed).
 */

import { hexKey } from '../../lib/hex.js';
import { parseServerTiles, voidNeighborKeys } from '../../lib/map_tiles.js';
import { visionRings, parseNeighborTiles } from '../../lib/fog_geometry.js';

/** Tile types that are not towers. Every other type is a tower iid. */
export const NON_TOWER_TYPES = new Set([
  'empty', 'void', 'path', 'castle', 'spawnpoint', 'building', 'bridge_0', 'bridge_1', 'bridge_2', 'slope',
]);

/** Terrain types that cannot be bought (server: engine/terrain.py IMPASSABLE). */
const UNBUYABLE_TERRAIN = new Set(['lake', 'river', 'rock']);

export class MapState {
  constructor() {
    /** @type {Map<string, {type:string, select?:string}>} includes client-only void tiles */
    this.tiles = new Map();
    /** @type {Map<string, {entry:object[]}>} by spawnpoint key, see setGated() */
    this.gated = new Map();
    this._gates = new Map();
    /** @type {{q:number, r:number}[]} own path, castle ← … ← spawnpoint order as sent by the server */
    this.path = [];
    /** @type {Map<string, {uid:number|null, iid:string|null, tile_type:string|null}>} viewport-bounded non-owned tiles */
    this.neighbors = new Map();
    /** @type {Map<number, {q:number,r:number}[]>} enemy uid → its critter path */
    this.enemyPaths = new Map();
    /** @type {Map<number, {iid:string, model:string, underConstruction:boolean, tiles:Map<string, {type:string}>}>} by enemy uid */
    this.enemyWalls = new Map();
    this.visionRadius = 1;
    /** Season terrain, non-grass hexes only (GET /api/map/terrain). @type {Map<string, object>} */
    this.terrain = new Map();
    /** Slopes nothing can be built on (terraced map with slopes_buildable: false): path only. @type {Set<string>} */
    this.slopes = new Set();
    /** Unbuyable hexes bordering the empire: not in `tiles`, but seen like the void ring. @type {Set<string>} */
    this.blocked = new Set();
    /** Vision rings around the own tiles (see lib/fog_geometry.js visionRings). */
    this.fog = { inner: new Set(), ring: new Set() };
    /** @type {Map<string, Set<Function>>} */
    this._listeners = new Map();
  }

  /**
   * The city gates the wall layer has put up. Their spawnpoint tiles draw no portal, plinth or ramp, and the path
   * starts in their doorway.
   * @param {{key:string, entry:{q:number, r:number}[]}[]} gates
   * @param {string|number} [owner]  whose wall the gates belong to; each owner replaces only its own
   */
  setGated(gates, owner = 'self') {
    this._gates.set(owner, gates);
    const next = new Map([...this._gates.values()].flat().map(({ key, entry }) => [key, { entry }]));
    if (JSON.stringify([...next]) === JSON.stringify([...this.gated])) return;
    this.gated = next;
    this._emit('gates');
  }

  on(event, fn) {
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(fn);
    return () => this._listeners.get(event).delete(fn);
  }

  _emit(event) {
    for (const fn of this._listeners.get(event) || []) fn(this);
  }

  /** @param {{tiles?:{q:number, r:number, type:string}[]}} data  set before the first map load */
  setTerrain(data) {
    this.terrain = new Map((data?.tiles || []).map((t) => [hexKey(t.q, t.r), t]));
    this.slopes = new Set((data?.slopes_buildable === false ? data.terraces.slopes : []).map(([q, r]) => hexKey(q, r)));
  }

  /**
   * Replace the map with a GET/PUT /api/map response.
   * @param {{tiles:Object, path?:number[][]|null}} data
   */
  setFromServer(data) {
    this.tiles = parseServerTiles(data.tiles);
    this.blocked = new Set();
    for (const key of voidNeighborKeys(this.tiles)) {
      if (UNBUYABLE_TERRAIN.has(this.terrain.get(key)?.type)) this.blocked.add(key);
      else this.tiles.set(key, { type: 'void' });
    }
    this.fog = visionRings(this.tiles, this.visionRadius, this.blocked); // before 'tiles': layers read both
    this._emit('tiles');
    this.setPath(data.path);
    this._emit('fog');
  }

  /**
   * Replace the fog-of-war data with a GET /api/map/neighbors response.
   * @param {{neighbor_tiles?:object[], vision_radius?:number, enemy_paths?:Object<string, {q:number,r:number}[]>,
   *   enemy_walls?:Object<string, object>}} data
   */
  setNeighbors(data) {
    if (data?.vision_radius != null) this.visionRadius = data.vision_radius;
    this.neighbors = parseNeighborTiles(data?.neighbor_tiles);
    this.enemyPaths = new Map(Object.entries(data?.enemy_paths || {})
      .filter(([, path]) => path?.length > 1)
      .map(([uid, path]) => [Number(uid), path]));
    this.enemyWalls = new Map(Object.entries(data?.enemy_walls || {}).map(([uid, wall]) => [Number(uid), {
      iid: wall.iid,
      model: wall.model,
      underConstruction: wall.under_construction,
      tiles: new Map(wall.tiles.map((t) => [hexKey(t.q, t.r), { type: t.type }])),
    }]));
    this._updateFog();
  }

  _updateFog() {
    this.fog = visionRings(this.tiles, this.visionRadius, this.blocked);
    this._emit('fog');
  }

  /** Enemy tile data at a hex, or null (unclaimed and own hexes are not enemy tiles). */
  enemyAt(q, r) {
    const n = this.neighbors.get(hexKey(q, r));
    return n?.uid != null ? n : null;
  }

  /** Hexes the own empire sees without fog: own tiles (incl. void ring) and the inner rings. */
  clearKeys() {
    return new Set([...this.tiles.keys(), ...this.fog.inner]);
  }

  /** @param {number[][]|{q:number,r:number}[]|null} path */
  setPath(path) {
    this.path = (path || []).map((p) => (Array.isArray(p) ? { q: p[0], r: p[1] } : { q: p.q, r: p.r }));
    this._emit('path');
  }

  /**
   * Apply local tile edits in one go (one 'tiles' event). Only existing non-void
   * tiles can change — void tiles are bought through the server.
   * @param {Array<[string, object]>} changes  [key, tile data] pairs
   * @returns {boolean} whether anything changed
   */
  applyChanges(changes) {
    let changed = false;
    for (const [key, data] of changes) {
      const current = this.tiles.get(key);
      if (!current || current.type === 'void') continue;
      this.tiles.set(key, data);
      changed = true;
    }
    if (changed) this._emit('tiles');
    return changed;
  }

  getTile(q, r) {
    return this.tiles.get(hexKey(q, r)) || null;
  }
}
