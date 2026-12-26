/**
 * Pure rules for waterside buildings (catalog `waterside: true`, the harbor): which neighboring lakes and
 * rivers they open to.
 *
 * The harbor's own hex is drawn as a lake tile that is open toward every lake or river next to it, and those
 * tiles are drawn with a model that is open toward the harbor. The harbor model (scene/harbor_assembly.js)
 * stands in that basin: a dock on every open edge, a quay on every other one.
 */

import { DIRS, hexKey, parseKey } from '../../lib/hex.js';
import { LAKE, statesOf, waterVariant } from '../../../tools/terrain/autotile.js';
import { placedBuildings } from './placement_rules.js';

const WATER = new Set(['lake', 'river']);

/**
 * The water a harbor on `hex` is joined to.
 * @param {{q:number, r:number}} hex
 * @param {Map<string, {type:string, variant?:string, rot?:number}>} terrain  season terrain by hex key
 * @returns {{open:boolean[], moles:number[], basin:{variant:string, rot:number},
 *   shores:Map<string, {variant:string, rot:number}>}|null}
 *   open: per direction (lib/hex.js DIRS) whether that edge is water; moles: directions `d` where the waters of the open
 *   edges d and d + 1 are apart, so that their common corner is land; basin: tile model of the harbor's own hex;
 *   shores: tile models of the neighbors, opened toward the harbor. Null without water next to the hex.
 */
export function harborLinks({ q, r }, terrain) {
  const shores = new Map();
  const states = DIRS.map(([dq, dr], d) => {
    const key = hexKey(q + dq, r + dr);
    const tile = terrain?.get(key);
    if (!WATER.has(tile?.type) || !tile.variant) return null;
    const joined = statesOf(tile.variant, tile.rot);
    joined[(d + 3) % 6] = LAKE;
    const model = waterVariant(joined);
    if (!model) return null;
    shores.set(key, model);
    return joined;
  });
  const open = states.map((s) => s !== null);
  if (!shores.size) return null;
  const moles = DIRS.map((_, d) => d).filter((d) => {
    const next = (d + 1) % 6;
    // Neighbor d sees neighbor d + 1 in direction d + 2
    return open[d] && open[next] && !(states[d][(d + 2) % 6] === LAKE && states[next][(d + 5) % 6] === LAKE);
  });
  return { open, moles, basin: waterVariant(open.map(Number)), shores };
}

/**
 * The direction the harbor's front looks: the middle of its longest row of open edges, the one nearest to the
 * camera (direction 5 is the bottom of the screen) among equals.
 */
export function harborFront(open) {
  const nearness = [4, 2, 0, 1, 3, 5];
  let best = null;
  for (let d = 0; d < 6; d++) {
    if (!open[d]) continue;
    let before = 0;
    let after = 0;
    while (before < 5 && open[(d + 5 - before) % 6]) before++;
    while (after < 5 && open[(d + 1 + after) % 6]) after++;
    const score = Math.min(before, after) * 100 + Math.min(before + after, 5) * 10 + nearness[d];
    if (!best || score > best.score) best = { d, score };
  }
  return best?.d ?? 5;
}

/**
 * Every placed waterside building that has water next to it.
 * @param {Map<string, object>} tiles
 * @param {Object<string, {waterside?:boolean}>} catalog
 * @param {Map<string, object>} terrain
 * @returns {Map<string, ReturnType<typeof harborLinks>>} by the hex key of the building
 */
export function harborsOn(tiles, catalog, terrain) {
  const out = new Map();
  for (const [iid, { anchor }] of placedBuildings(tiles)) {
    if (!catalog?.[iid]?.waterside) continue;
    const links = harborLinks(anchor, terrain);
    if (links) out.set(hexKey(anchor.q, anchor.r), links);
  }
  return out;
}

/**
 * The own harbors and those of the neighbor empires in view. Harbors sharing a lake or river tile each open it on
 * their side; the own ones come first, and a side the tile has no model for stays closed (a quay).
 * @param {{tiles:Map<string, object>, neighbors:Map<string, {uid:number|null, iid:string|null, tile_type:string|null}>,
 *   terrain:Map<string, object>}} state  MapState
 * @param {Object<string, {waterside?:boolean}>} catalog
 * @returns {Map<string, ReturnType<typeof harborLinks>>} by the hex key of the building
 */
export function harborsInView(state, catalog) {
  const out = harborsOn(state.tiles, catalog, state.terrain);
  const foreign = [...state.neighbors].filter(([key, n]) => n.uid != null && n.tile_type === 'building'
    && catalog?.[n.iid]?.waterside && !out.has(key));
  if (!foreign.length) return out;
  const terrain = new Map(state.terrain);
  const open = (links) => links.shores.forEach((shore, key) => terrain.set(key, { ...terrain.get(key), ...shore }));
  out.forEach(open);
  for (const [key] of foreign) {
    const links = harborLinks(parseKey(key), terrain);
    if (!links) continue;
    out.set(key, links);
    open(links);
  }
  return out;
}
