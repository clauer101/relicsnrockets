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
export const NON_TOWER_TYPES = new Set(['empty', 'void', 'path', 'castle', 'spawnpoint', 'building']);

export class MapState {
  constructor() {
    /** @type {Map<string, {type:string, select?:string}>} includes client-only void tiles */
    this.tiles = new Map();
    /** @type {{q:number, r:number}[]} own path, castle ← … ← spawnpoint order as sent by the server */
    this.path = [];
    /** @type {Map<string, {uid:number|null, iid:string|null, tile_type:string|null}>} viewport-bounded non-owned tiles */
    this.neighbors = new Map();
    /** @type {Map<number, {q:number,r:number}[]>} enemy uid → its critter path */
    this.enemyPaths = new Map();
    this.visionRadius = 1;
    /** Vision rings around the own tiles (see lib/fog_geometry.js visionRings). */
    this.fog = { inner: new Set(), ring: new Set() };
    /** @type {Map<string, Set<Function>>} */
    this._listeners = new Map();
  }

  on(event, fn) {
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(fn);
    return () => this._listeners.get(event).delete(fn);
  }

  _emit(event) {
    for (const fn of this._listeners.get(event) || []) fn(this);
  }

  /**
   * Replace the map with a GET/PUT /api/map response.
   * @param {{tiles:Object, path?:number[][]|null}} data
   */
  setFromServer(data) {
    this.tiles = parseServerTiles(data.tiles);
    for (const key of voidNeighborKeys(this.tiles)) this.tiles.set(key, { type: 'void' });
    this.fog = visionRings(this.tiles, this.visionRadius); // before 'tiles': layers read both
    this._emit('tiles');
    this.setPath(data.path);
    this._emit('fog');
  }

  /**
   * Replace the fog-of-war data with a GET /api/map/neighbors response.
   * @param {{neighbor_tiles?:object[], vision_radius?:number, enemy_paths?:Object<string, {q:number,r:number}[]>}} data
   */
  setNeighbors(data) {
    if (data?.vision_radius != null) this.visionRadius = data.vision_radius;
    this.neighbors = parseNeighborTiles(data?.neighbor_tiles);
    this.enemyPaths = new Map(Object.entries(data?.enemy_paths || {})
      .filter(([, path]) => path?.length > 1)
      .map(([uid, path]) => [Number(uid), path]));
    this._updateFog();
  }

  _updateFog() {
    this.fog = visionRings(this.tiles, this.visionRadius);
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

  /** Keys of the tiles on the own path (for terrain tinting). */
  pathKeys() {
    return new Set(this.path.map((p) => hexKey(p.q, p.r)));
  }
}
