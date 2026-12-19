/**
 * Pure map-editor rules (no DOM, no three.js). The server stays the authority —
 * these only decide what the client offers and when it is worth saving.
 */

import { NON_TOWER_TYPES } from '../state/map_state.js';

/** Unique base types: placing one moves the existing one. */
export const BASE_TYPES = ['castle', 'spawnpoint'];

export function isTowerType(type) {
  return !!type && !NON_TOWER_TYPES.has(type);
}

/** Era bases are buildings with an iid BASE_<ERA> (server: tile_types.is_era_base_tile). */
/** Same list as the server: other BASE_* iids (BASE_CAMP) are ordinary buildings. */
const ERA_BASE_IIDS = new Set([
  'STONE', 'NEOLITHIC', 'BRONZE', 'IRON', 'MEDIEVAL', 'RENAISSANCE', 'INDUSTRIAL', 'MODERN', 'FUTURE',
].map((era) => `BASE_${era}`));

/** The castle: a plain castle tile, or an era base building that takes its place. */
export function isCastleTile(tile) {
  if (tile?.type === 'castle') return true;
  return tile?.type === 'building' && ERA_BASE_IIDS.has(tile.iid);
}

/**
 * Warning to show instead of saving, or null when the map has both bases.
 * @param {Map<string, {type:string, iid?:string}>} tiles
 */
export function missingBaseMessage(tiles) {
  const list = [...tiles.values()];
  if (!list.some(isCastleTile)) return '⚠️ No castle placed';
  if (!list.some((t) => t.type === 'spawnpoint')) return '⚠️ No spawnpoint placed';
  return null;
}

/**
 * Tile changes for placing `type` on an empty tile: bases are unique, so an
 * existing castle/spawnpoint becomes empty.
 * @param {Map<string, {type:string}>} tiles
 * @returns {Array<[string, {type:string}]>|null} null if the target is not empty
 */
export function placementChanges(tiles, key, type) {
  if (tiles.get(key)?.type !== 'empty') return null;
  const changes = [];
  if (BASE_TYPES.includes(type)) {
    for (const [k, t] of tiles) if (t.type === type && k !== key) changes.push([k, { type: 'empty' }]);
  }
  changes.push([key, { type }]);
  return changes;
}

/** Target-mode value as stored on a tile ('first' is the default and not stored). */
export function storedSelect(value) {
  return value === 'first' ? undefined : value;
}
