/**
 * Empire names by uid — the summary only carries uids. Loaded on demand and
 * shared by the HUD (incoming armies) and the tile overlays (enemy territory).
 */

import { rest } from '../../rest.js';

const AI_UID = 0;
const REFRESH_MS = 60000; // a name missing from the cache triggers one reload per minute

let names = new Map();
let loadedAt = 0;
let pending = null;

/** Name known so far (no request), or null. The AI attacker is "AI". */
export function peekEmpireName(uid) {
  return uid === AI_UID ? 'AI' : names.get(uid) ?? null;
}

/**
 * @param {number[]} [uids]  uids the caller needs; unknown ones reload the list (at most once a minute)
 * @returns {Promise<Map<number,string>>}
 */
export function loadEmpireNames(uids = []) {
  if (pending) return pending;
  const missing = uids.some((u) => u !== AI_UID && !names.has(u));
  if (loadedAt && !(missing && performance.now() - loadedAt > REFRESH_MS)) return Promise.resolve(names);
  pending = rest.getEmpires()
    .then((resp) => {
      names = new Map((resp?.empires || []).map((e) => [e.uid, e.name]));
      loadedAt = performance.now();
      return names;
    })
    .catch(() => names)
    .finally(() => { pending = null; });
  return pending;
}
