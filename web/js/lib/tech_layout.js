/**
 * Tech tree layout and status — pure functions over the items catalog.
 *
 * Knowledge items are grouped by era. Inside an era a node's depth is the
 * longest chain of same-era knowledge requirements leading to it, so every
 * depth is one honeycomb row (split into several rows when it has more nodes
 * than fit the panel width). Rows are ordered by the barycenter of their
 * requirements to keep connector lines short.
 */

import { ERA_KEYS, ERA_YAML_TO_KEY } from './eras.js';
import { completedAndExcluded } from './queue_progress.js';

/**
 * @param {Record<string, object>} catalog  items.catalog
 * @returns {Record<string, string[]>} era key → knowledge iids (catalog order)
 */
export function knowledgeByEra(catalog) {
  const byEra = Object.fromEntries(ERA_KEYS.map((e) => [e, []]));
  for (const [iid, info] of Object.entries(catalog || {})) {
    if (info.item_type !== 'knowledge') continue;
    const era = ERA_YAML_TO_KEY[info.era];
    if (era) byEra[era].push(iid);
  }
  return byEra;
}

/**
 * Depth of each item = longest chain of requirements inside the same era.
 * @param {string[]} eraIids
 * @param {Record<string, object>} catalog
 * @returns {Map<string, number>}
 */
export function eraDepths(eraIids, catalog) {
  const inEra = new Set(eraIids);
  const depth = new Map();
  const visiting = new Set();
  const depthOf = (iid) => {
    if (depth.has(iid)) return depth.get(iid);
    if (visiting.has(iid)) return 0; // cycle guard
    visiting.add(iid);
    const reqs = (catalog[iid]?.requirements || []).filter((r) => inEra.has(r));
    const d = reqs.length ? Math.max(...reqs.map((r) => depthOf(r) + 1)) : 0;
    visiting.delete(iid);
    depth.set(iid, d);
    return d;
  };
  eraIids.forEach(depthOf);
  return depth;
}

/**
 * Rows of the tree, top to bottom, grouped by era.
 * @param {Record<string, object>} catalog
 * @param {number} perRow  max nodes in one row (>= 1)
 * @returns {{era:string, rows:string[][]}[]} eras without knowledge are omitted
 */
export function layoutTree(catalog, perRow) {
  const cap = Math.max(1, Math.floor(perRow));
  const byEra = knowledgeByEra(catalog);
  const order = new Map(); // iid → column fraction (0..1) of its row, for barycenters
  const result = [];

  for (const era of ERA_KEYS) {
    const iids = byEra[era];
    if (!iids.length) continue;
    const depths = eraDepths(iids, catalog);
    const maxDepth = Math.max(...depths.values());
    const rows = [];
    for (let d = 0; d <= maxDepth; d++) {
      const level = iids.filter((iid) => depths.get(iid) === d);
      if (!level.length) continue;
      const bary = (iid) => {
        const xs = (catalog[iid].requirements || []).filter((r) => order.has(r)).map((r) => order.get(r));
        return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0.5;
      };
      const sorted = level
        .map((iid, i) => ({ iid, i, b: bary(iid) }))
        .sort((a, b) => a.b - b.b || a.i - b.i)
        .map((e) => e.iid);
      const nRows = Math.ceil(sorted.length / cap);
      const size = Math.ceil(sorted.length / nRows); // even rows instead of 4+1
      for (let r = 0; r < nRows; r++) {
        const row = sorted.slice(r * size, (r + 1) * size);
        row.forEach((iid, i) => order.set(iid, row.length === 1 ? 0.5 : i / (row.length - 1)));
        rows.push(row);
      }
    }
    result.push({ era, rows });
  }
  return result;
}

/**
 * @param {string} iid
 * @param {object} summary
 * @param {object} items  /api/empire/items response
 * @param {{completed:Set<string>, excluded:Set<string>}} [ctx]  from completedAndExcluded (hoist for loops)
 * @returns {'done'|'research'|'avail'|'excluded'|'locked'}
 */
export function techStatus(iid, summary, items, ctx) {
  const { completed, excluded } = ctx || completedAndExcluded(summary, items.catalog, ['completed_research', 'completed_buildings']);
  if (completed.has(iid)) return 'done';
  if (excluded.has(iid)) return 'excluded';
  if (iid === summary.research_queue) return 'research';
  return items.knowledge?.[iid] ? 'avail' : 'locked';
}

/** Unlock categories shown in the tree, keyed by the catalog `item_type`. */
export const UNLOCK_TYPES = {
  building: 'b',
  structure: 'w',
  critter: 'u',
};

/**
 * What each knowledge item unlocks: buildings, towers and units that list it as
 * a requirement (reverse requirement map).
 * @param {Record<string, object>} catalog
 * @returns {Record<string, {type:'b'|'w'|'u', iid:string, name:string}[]>}
 */
export function unlocksOf(catalog) {
  const map = {};
  for (const [iid, info] of Object.entries(catalog || {})) {
    const type = UNLOCK_TYPES[info.item_type];
    if (!type) continue;
    for (const req of info.requirements || []) {
      if (catalog[req]?.item_type !== 'knowledge') continue;
      (map[req] ||= []).push({ type, iid, name: info.name || iid });
    }
  }
  return map;
}
