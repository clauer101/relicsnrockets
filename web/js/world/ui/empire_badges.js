/**
 * Unread badges of the Empire panel: a red dot on the Citizens tab while a new
 * citizen can be bought (Grow Settlement), and on the Ruler tab after a ruler
 * level-up. The dots also show on the empire name in the ribbon and disappear
 * once the tab was visited ("read"), like an unread-message marker.
 *
 *  - Citizens: pending while the culture covers the next citizen; read when the
 *    tab is visited; it re-arms when the empire can no longer afford one.
 *  - Ruler: pending while the ruler's level is above the last level seen on the
 *    Ruler tab (remembered across reloads). The first ever look sets the baseline.
 *
 * The decision data (price, level) are server values from the summary.
 */

import { eventBus } from '../../events.js';
import { state } from '../../state.js';

const STORAGE_PREFIX = 'e3_ruler_seen_';

export class EmpireBadges {
  /** @param {{getItem:Function, setItem:Function}} [storage] */
  constructor(storage = globalThis.localStorage) {
    this._storage = storage;
    this._listeners = new Set();
    this._citizensSeen = false;
    this._rulerSeen = null; // last seen ruler level
    this._viewing = null;
    this._key = null;
    this.pending = { citizens: false, ruler: false };
  }

  /** Called with `{citizens, ruler, any}` whenever the pending set changes. */
  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  /** @returns {boolean} whether a dot shows on the empire name */
  get any() {
    return this.pending.citizens || this.pending.ruler;
  }

  /** The Empire panel shows this tab right now (null: closed) — it counts as read. */
  setViewing(tab, summary = state.summary) {
    this._viewing = tab;
    if (summary) this.update(summary);
  }

  /** @param {object} summary  /api/empire/summary response */
  update(summary) {
    const key = `${STORAGE_PREFIX}${state.auth?.uid ?? 'me'}`;
    if (key !== this._key) {
      this._key = key;
      const stored = Number(this._storage?.getItem(key));
      this._rulerSeen = Number.isFinite(stored) && stored > 0 ? stored : null;
    }

    const affordable = (summary.resources?.culture ?? 0) >= (summary.citizen_price ?? Infinity);
    if (!affordable) this._citizensSeen = false;
    else if (this._viewing === 'citizens') this._citizensSeen = true;

    const level = summary.ruler?.level ?? 0;
    if (level > 0) {
      if (this._rulerSeen == null || this._viewing === 'ruler' || level < this._rulerSeen) {
        this._rulerSeen = level; // baseline, visited, or ruler reset
        this._storage?.setItem(this._key, String(level));
      }
    }

    const next = { citizens: affordable && !this._citizensSeen, ruler: level > 0 && level > this._rulerSeen };
    if (next.citizens !== this.pending.citizens || next.ruler !== this.pending.ruler) {
      this.pending = next;
      for (const fn of this._listeners) fn(next);
    }
  }
}

/** The app-wide instance, fed by summary refreshes. */
export const empireBadges = new EmpireBadges();

/** Start following the summary (call once after the first summary is loaded). */
export function startEmpireBadges(summary) {
  empireBadges.update(summary);
  eventBus.on('state:summary', (s) => empireBadges.update(s));
}

/** HTML of the red dot — hidden until `data-badge` flips. */
export function badgeDotHtml(name) {
  return `<span class="badge-dot" data-badge="${name}" hidden aria-hidden="true"></span>`;
}
