/**
 * Fog-of-war geometry for the 3D world (js/world/scene/fog_layer.js). Pure functions, no rendering.
 *
 * Inputs:
 *   tiles      Map "q,r" → {type}: own tiles incl. the client-only void ring
 *   neighbors  Map "q,r" → {uid, iid, tile_type}: viewport-bounded non-owned
 *              tiles from GET /api/map/neighbors (uid null = unclaimed)
 */

import { hexKey, parseKey, hexNeighbors } from './hex.js';

/**
 * Index of the hex corner that starts the edge facing neighbor `i` (= DIRS[i]).
 * The edge runs from corner `edgeCorner(i)` to corner `(edgeCorner(i) + 1) % 6`
 * of hexCorners() — flat-top hexes, y down (screen) or z (3D world).
 */
export const edgeCorner = (i) => (6 - i) % 6;

/**
 * Vision rings around the own tiles (BFS over hexes that are not tiles).
 * @param {Map<string, object>} tiles
 * @param {number} visionRadius
 * @param {Iterable<string>} [blocked]  unbuyable hexes (water, rock) bordering the
 *   empire: no void tile, but seen like one — clear, and the view extends past them
 * @returns {{inner:Set<string>, ring:Set<string>}}
 *   inner: the first `visionRadius - 1` rings — fully visible, no fog.
 *   ring:  the `visionRadius`-th ring — drawn with a fog overlay.
 */
export function visionRings(tiles, visionRadius, blocked = []) {
  const inner = new Set(blocked);
  const base = new Set([...tiles.keys(), ...inner]);
  let frontier = base;
  for (let step = 0; step < visionRadius - 1; step++) {
    const next = new Set();
    for (const key of frontier) {
      for (const nk of _neighborKeys(key)) {
        if (!base.has(nk) && !inner.has(nk)) { inner.add(nk); next.add(nk); }
      }
    }
    frontier = next;
  }
  const ring = new Set();
  for (const key of frontier) {
    for (const nk of _neighborKeys(key)) {
      if (!base.has(nk) && !inner.has(nk)) ring.add(nk);
    }
  }
  return { inner, ring };
}

/**
 * Owner of a hex: 'self' (own non-void tile), 'e:<uid>' (enemy) or 'none'.
 * @param {string} key
 * @param {Map<string, object>} tiles
 * @param {Map<string, {uid:number|null}>} neighbors
 */
export function ownerOf(key, tiles, neighbors) {
  const own = tiles.get(key);
  if (own && own.type !== 'void') return 'self';
  const nb = neighbors.get(key);
  if (nb && nb.uid != null) return 'e:' + nb.uid;
  return 'none';
}

/**
 * Border edges between owners. An edge is `{key, corner}`: the segment from
 * corner `corner` to `corner + 1` of the hex `key` (see edgeCorner). Edges
 * against the fog ring are never drawn.
 *
 *   own:   outline of the own empire plus the visible (inner) non-enemy hexes
 *   enemy: outline of each enemy cluster
 *
 * `ownHexes` / `enemyHexes` are the hexes the edges belong to — a renderer
 * can clip its strokes to them so lines stay inside their own tiles.
 *
 * @param {Map<string, object>} tiles
 * @param {Map<string, {uid:number|null}>} neighbors
 * @param {{inner:Set<string>, ring:Set<string>}} rings  from visionRings()
 * @returns {{own:{key:string,corner:number}[], enemy:{key:string,corner:number}[],
 *            ownHexes:string[], enemyHexes:string[]}}
 */
export function borderEdges(tiles, neighbors, { inner, ring }) {
  const own = [];
  const enemy = [];
  const ownHexes = [];
  const enemyHexes = [];

  for (const [key, data] of tiles) {
    if (data.type === 'void') continue;
    ownHexes.push(key);
    _neighborKeys(key).forEach((nk, i) => {
      if (ownerOf(nk, tiles, neighbors) === 'self' || ring.has(nk)) return;
      own.push({ key, corner: edgeCorner(i) });
    });
  }
  for (const key of inner) {
    if (neighbors.get(key)?.uid != null) continue; // enemy hexes: enemy pass
    ownHexes.push(key);
    _neighborKeys(key).forEach((nk, i) => {
      if (tiles.has(nk) || inner.has(nk) || ring.has(nk)) return;
      own.push({ key, corner: edgeCorner(i) });
    });
  }
  for (const [key, data] of neighbors) {
    if (data.uid == null) continue;
    const self = 'e:' + data.uid;
    enemyHexes.push(key);
    _neighborKeys(key).forEach((nk, i) => {
      if (ownerOf(nk, tiles, neighbors) === self || ring.has(nk)) return;
      enemy.push({ key, corner: edgeCorner(i) });
    });
  }
  return { own, enemy, ownHexes, enemyHexes };
}

/**
 * Outline of the own empire: every edge between an own (non-void) tile and a hex that is not one.
 * This is the frame walls stand on. Edges have the shape of borderEdges(), plus the hex they face.
 * @param {Map<string, object>} tiles
 * @returns {{key:string, corner:number, facing:string}[]}
 */
export function empireOutline(tiles) {
  const edges = [];
  for (const [key, data] of tiles) {
    if (data.type === 'void') continue;
    _neighborKeys(key).forEach((nk, i) => {
      const next = tiles.get(nk);
      if (next && next.type !== 'void') return;
      edges.push({ key, corner: edgeCorner(i), facing: nk });
    });
  }
  return edges;
}

/**
 * Cut paths to the visible hexes: every run of consecutive visible path
 * hexes with at least two points becomes one segment.
 * @param {Iterable<{q:number,r:number}[]>} paths
 * @param {Set<string>} visibleKeys
 * @returns {{q:number,r:number}[][]}
 */
export function clipPaths(paths, visibleKeys) {
  const segments = [];
  for (const path of paths) {
    let segment = [];
    for (const p of path) {
      if (visibleKeys.has(hexKey(p.q, p.r))) {
        segment.push(p);
      } else {
        if (segment.length > 1) segments.push(segment);
        segment = [];
      }
    }
    if (segment.length > 1) segments.push(segment);
  }
  return segments;
}

/**
 * Parse the `neighbor_tiles` list of GET /api/map/neighbors into a Map.
 * @param {{q:number, r:number, uid?:number|null, iid?:string|null, tile_type?:string|null}[]} list
 * @returns {Map<string, {uid:number|null, iid:string|null, tile_type:string|null}>}
 */
export function parseNeighborTiles(list) {
  return new Map((list || []).map((t) => [hexKey(t.q, t.r),
    { uid: t.uid ?? null, iid: t.iid ?? null, tile_type: t.tile_type ?? null }]));
}

/** Tile types of enemy hexes that carry no structure. */
const NON_STRUCTURE_TILE = new Set(['empty', 'void', 'blocked', 'land', 'path', 'slope']);

/**
 * Enemy structures to show: towers, castles and spawnpoints on enemy hexes.
 * @param {Map<string, {uid:number|null, iid:string|null, tile_type:string|null}>} neighbors
 * @returns {{key:string, iid:string}[]}
 */
export function enemyStructures(neighbors) {
  const out = [];
  for (const [key, data] of neighbors) {
    if (data.uid == null || !data.iid) continue;
    const tileType = (data.tile_type ?? data.iid).toLowerCase();
    if (NON_STRUCTURE_TILE.has(tileType)) continue;
    out.push({ key, iid: data.iid });
  }
  return out;
}

function _neighborKeys(key) {
  const { q, r } = parseKey(key);
  return hexNeighbors(q, r).map((n) => hexKey(n.q, n.r));
}
