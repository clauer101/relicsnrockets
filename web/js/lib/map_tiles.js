/**
 * Map tile helpers shared by the classic hex map (lib/hex_grid.js) and the 3D
 * world (js/world/state/map_state.js).
 *
 * Tiles are kept in a Map keyed "q,r" → tile data `{type, select?, ...}`.
 * `void` tiles are the client-only ring of buyable hexes around the real
 * tiles; they are never sent to the server.
 */

import { hexKey, parseKey, hexNeighbors } from './hex.js';

/**
 * Parse the `tiles` object of GET/PUT /api/map into a Map.
 * Values may be a type string or an object `{type, select, ...}`.
 * @param {Object<string, string|object>} tilesObj
 * @returns {Map<string, object>}
 */
export function parseServerTiles(tilesObj) {
  const tiles = new Map();
  for (const [key, value] of Object.entries(tilesObj || {})) {
    tiles.set(key, typeof value === 'string' ? { type: value } : value);
  }
  return tiles;
}

/**
 * Keys of all hexes adjacent to a non-void tile that are not tiles themselves.
 * @param {Map<string, object>} tiles
 * @returns {string[]}
 */
export function voidNeighborKeys(tiles) {
  const result = new Set();
  for (const [key, data] of tiles) {
    if (data.type === 'void') continue;
    const { q, r } = parseKey(key);
    for (const nb of hexNeighbors(q, r)) {
      const nbKey = hexKey(nb.q, nb.r);
      if (!tiles.has(nbKey)) result.add(nbKey);
    }
  }
  return [...result];
}

/**
 * Serialize tiles for PUT /api/map: void tiles are dropped, a tile is a type
 * string unless it carries a non-default target mode (`select`).
 * @param {Map<string, object>} tiles
 * @returns {Object<string, string|{type:string, select:string}>}
 */
export function serializeTiles(tiles) {
  const out = {};
  for (const [key, data] of tiles) {
    if (data.type === 'void') continue;
    if (data.select && data.select !== 'first') {
      out[key] = { type: data.type || 'empty', select: data.select };
    } else {
      out[key] = data.type || 'empty';
    }
  }
  return out;
}
