/**
 * Pure rules for waterside buildings (catalog `waterside: true`, the harbor): which neighboring lakes and
 * rivers they open to.
 *
 * The harbor's own hex is drawn as a lake tile that is open toward every lake or river next to it, and those
 * tiles are drawn with a model that is open toward the harbor. The harbor model (scene/harbor_assembly.js)
 * stands in that basin: a dock on every open edge, a quay on every other one.
 *
 * A building of several hexes is linked hex by hex. Hexes at the water share one basin; the others are its dry yard.
 */

import { DIRS, hexKey, parseKey } from '../../lib/hex.js';
import { LAKE, statesOf, waterVariant } from '../../../tools/terrain/autotile.js';
import { footprintCells, placedBuildings } from './placement_rules.js';

const WATER = new Set(['lake', 'river']);

/**
 * @typedef {{open:boolean[], joint:boolean[], moles:number[], basin:{variant:string, rot:number}|null,
 *   shores:Map<string, {variant:string, rot:number}>}} HarborLinks  one hex of a harbor
 *   open: per direction (lib/hex.js DIRS) whether that edge is a lake or river; joint: whether it leads to another hex
 *   of the same building; moles: directions `d` where the waters of the edges d and d + 1 are apart, so that their
 *   common corner is land; basin: tile model of the hex itself, null on a dry hex; shores: tile models of the
 *   neighbors, opened toward the harbor.
 */

/**
 * The water a harbor on `cells` is joined to.
 * @param {{q:number, r:number}[]} cells  every hex of the building
 * @param {Map<string, {type:string, variant?:string, rot?:number}>} terrain  season terrain by hex key
 * @returns {HarborLinks[]|null}  in the order of `cells`; null without water next to any of them
 */
export function harborSite(cells, terrain) {
  const index = new Map(cells.map(({ q, r }, i) => [hexKey(q, r), i]));
  /** Edge states of the water next to the building, opened toward all of its hexes. */
  const water = new Map();
  const site = cells.map(({ q, r }) => {
    const shores = new Map();
    const around = DIRS.map(([dq, dr]) => hexKey(q + dq, r + dr));
    around.forEach((key, d) => {
      const tile = terrain?.get(key);
      if (index.has(key) || !WATER.has(tile?.type) || !tile.variant) return;
      const states = [...(water.get(key) ?? statesOf(tile.variant, tile.rot))];
      states[(d + 3) % 6] = LAKE;
      const model = waterVariant(states);
      if (!model) return;
      shores.set(key, model);
      water.set(key, states);
    });
    return { around, shores, open: around.map((key) => shores.has(key)), joint: around.map((key) => index.has(key)) };
  });
  const wet = site.map(({ shores }) => shores.size > 0);
  if (!wet.includes(true)) return null;
  const basins = site.map(({ around, open }, i) => around.map(
    (key, d) => Number(wet[i] && (open[d] || (index.has(key) && wet[index.get(key)])))));
  return site.map(({ around, shores, open, joint }, i) => {
    const statesAt = (d) => (index.has(around[d]) ? basins[index.get(around[d])] : water.get(around[d]));
    const moles = DIRS.map((_, d) => d).filter((d) => {
      const next = (d + 1) % 6;
      // Neighbor d sees neighbor d + 1 in direction d + 2
      return basins[i][d] && basins[i][next]
        && !(statesAt(d)[(d + 2) % 6] === LAKE && statesAt(next)[(d + 5) % 6] === LAKE);
    });
    return { open, joint, moles, basin: wet[i] ? waterVariant(basins[i]) : null, shores };
  });
}

/** harborSite() of a harbor on a single hex: its links, or null without water next to it. */
export function harborLinks(hex, terrain) {
  return harborSite([hex], terrain)?.[0] ?? null;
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

/** Add the links of a site to `out` by hex key. */
function addSite(out, cells, site) {
  cells.forEach(({ q, r }, i) => out.set(hexKey(q, r), site[i]));
}

/**
 * Every placed waterside building that has water next to it.
 * @param {Map<string, object>} tiles
 * @param {Object<string, {waterside?:boolean}>} catalog
 * @param {Map<string, object>} terrain
 * @returns {Map<string, HarborLinks>} by hex key, for every hex of the building
 */
export function harborsOn(tiles, catalog, terrain) {
  const out = new Map();
  for (const [iid, { anchor, footprint }] of placedBuildings(tiles)) {
    if (!catalog?.[iid]?.waterside) continue;
    const cells = footprintCells(anchor, footprint);
    const site = harborSite(cells, terrain);
    if (site) addSite(out, cells, site);
  }
  return out;
}

/**
 * The own harbors and those of the neighbor empires in view. Harbors sharing a lake or river tile each open it on
 * their side; the own ones come first, and a side the tile has no model for stays closed (a quay).
 * @param {{tiles:Map<string, object>, neighbors:Map<string, {uid:number|null, iid:string|null, tile_type:string|null}>,
 *   terrain:Map<string, object>}} state  MapState
 * @param {Object<string, {waterside?:boolean}>} catalog
 * @returns {Map<string, HarborLinks>} by hex key, for every (visible) hex of the building
 */
export function harborsInView(state, catalog) {
  const out = harborsOn(state.tiles, catalog, state.terrain);
  /** One building per empire and kind: the visible hexes of each. */
  const foreign = new Map();
  for (const [key, n] of state.neighbors) {
    if (n.uid == null || n.tile_type !== 'building' || !catalog?.[n.iid]?.waterside || out.has(key)) continue;
    const id = `${n.uid}:${n.iid}`;
    if (!foreign.has(id)) foreign.set(id, []);
    foreign.get(id).push(parseKey(key));
  }
  if (!foreign.size) return out;
  const terrain = new Map(state.terrain);
  const open = (links) => links.shores.forEach((shore, key) => terrain.set(key, { ...terrain.get(key), ...shore }));
  out.forEach(open);
  for (const cells of foreign.values()) {
    const site = harborSite(cells, terrain);
    if (!site) continue;
    addSite(out, cells, site);
    site.forEach(open);
  }
  return out;
}
