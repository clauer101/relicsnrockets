/**
 * Build/research queue progress — shared by the classic queue views
 * (lib/queue_view.js) and the 3D HUD (world/ui/overview.js, world overlays).
 *
 * The server reports the remaining effort per item in `summary[storedKey][iid]`.
 * A missing value, or one at/above the full effort, means "not started yet".
 */

import { calcBuildSpeed, calcResearchSpeed } from './speed.js';

/** Queue definitions: where each queue lives in the summary and items responses. */
export const QUEUES = {
  buildings: {
    queueKey: 'build_queue',
    categoryKey: 'buildings',
    storedKey: 'buildings',
    completedKeys: ['completed_buildings', 'completed_research'],
    speedFn: calcBuildSpeed,
  },
  research: {
    queueKey: 'research_queue',
    categoryKey: 'knowledge',
    storedKey: 'knowledge',
    completedKeys: ['completed_research', 'completed_buildings'],
    speedFn: calcResearchSpeed,
  },
};

/**
 * @param {object} summary   /api/empire/summary response
 * @param {object} info      item entry (needs `effort`)
 * @param {string} iid
 * @param {string} storedKey summary key of the remaining-effort map
 * @param {(summary:object) => number} speedFn  effort units per second
 * @returns {{fullEffort:number, remaining:number, multiplier:number, remainSecs:number,
 *            pct:number, wasStarted:boolean}}
 */
export function queueProgress(summary, info, iid, storedKey, speedFn) {
  const fullEffort = info?.effort || 0;
  const stored = summary?.[storedKey]?.[iid];
  const wasStarted = stored != null && stored < fullEffort;
  const remaining = wasStarted ? stored : fullEffort;
  const multiplier = speedFn(summary);
  const remainSecs = multiplier > 0 ? remaining / multiplier : remaining;
  return { fullEffort, remaining, multiplier, remainSecs, pct: effortPct(fullEffort, remaining), wasStarted };
}

/**
 * Progress in percent (0–100) for a remaining effort.
 * @param {number} fullEffort
 * @param {number} remaining
 */
export function effortPct(fullEffort, remaining) {
  return fullEffort > 0 ? Math.max(0, Math.min(100, (1 - remaining / fullEffort) * 100)) : 0;
}

/**
 * The active item of a queue with its progress, or null when the queue is idle.
 * @param {object} summary
 * @param {object} items      /api/empire/items response
 * @param {'buildings'|'research'} queue
 * @returns {null | ({iid:string, name:string} & ReturnType<typeof queueProgress>)}
 */
export function activeQueueItem(summary, items, queue) {
  const q = QUEUES[queue];
  const iid = summary?.[q.queueKey];
  if (!iid) return null;
  const info = items?.[q.categoryKey]?.[iid];
  return { iid, name: info?.name || iid, ...queueProgress(summary, info, iid, q.storedKey, q.speedFn) };
}

/**
 * Gold discount of a queue category (buildings only: `building_cost_modifier`).
 * @param {object} summary
 * @param {string} categoryKey  'buildings' | 'knowledge'
 */
export function goldDiscount(summary, categoryKey) {
  return categoryKey === 'buildings' ? (summary?.effects?.building_cost_modifier ?? 0) : 0;
}

/**
 * Cost of one resource after the category's gold discount.
 * @param {string} resource
 * @param {number} cost
 * @param {number} discount  from goldDiscount()
 */
export function discountedCost(resource, cost, discount) {
  return resource === 'gold' && discount > 0 ? cost * Math.max(0, 1 - discount) : cost;
}

/**
 * Item ids that are completed and those blocked by an exclusive ("epic") item,
 * in either direction.
 * @param {object} summary
 * @param {object} catalog  items.catalog
 * @param {string[]} completedKeys
 * @returns {{completed:Set<string>, excluded:Set<string>}}
 */
export function completedAndExcluded(summary, catalog, completedKeys) {
  const completed = new Set(completedKeys.flatMap((k) => summary?.[k] || []));
  const excluded = new Set();
  for (const compIid of completed) {
    for (const excl of catalog?.[compIid]?.excludes || []) excluded.add(excl);
  }
  for (const [iid, info] of Object.entries(catalog || {})) {
    if (completed.has(iid)) continue;
    for (const excl of info.excludes || []) {
      if (completed.has(excl)) excluded.add(iid);
    }
  }
  return { completed, excluded };
}

/**
 * @param {string} iid
 * @param {{completed:Set<string>, excluded:Set<string>, activeIid:string|null}} ctx
 * @returns {'completed'|'excluded'|'in-progress'|'available'}
 */
export function queueItemStatus(iid, { completed, excluded, activeIid }) {
  if (completed.has(iid)) return 'completed';
  if (excluded.has(iid)) return 'excluded';
  if (iid === activeIid) return 'in-progress';
  return 'available';
}

/**
 * Queue entries sorted by total cost, the active item first.
 * @param {Record<string, object>} itemMap
 * @param {string|null} activeIid
 * @returns {[string, object][]}
 */
export function sortedQueueEntries(itemMap, activeIid) {
  const totalCost = (info) => Object.values(info.costs || {}).reduce((s, v) => s + v, 0);
  const entries = Object.entries(itemMap || {}).sort(([, a], [, b]) => totalCost(a) - totalCost(b));
  if (activeIid) entries.sort(([a], [b]) => (b === activeIid) - (a === activeIid));
  return entries;
}
