/**
 * Unread badges of the Empire panel: a red dot on the Citizens tab while a new
 * citizen can be bought (Grow Settlement), and on the Ruler tab while the ruler
 * has an unspent level-up. The ruler dot also shows on the empire name in the
 * HUD bar (the citizen dot does not). The ruler dot stays until the level-up
 * points are spent. Ruler XP alone never lights a dot.
 *
 *  - Citizens: pending while the culture covers the next citizen; read when the
 *    tab is visited; it re-arms when the empire can no longer afford one.
 *  - Ruler: pending while `summary.ruler.free_points` > 0 (server value).
 *
 * The decision data (price, free points) are server values from the summary.
 */

import { eventBus } from '../../events.js';
import { state } from '../../state.js';

export class EmpireBadges {
  constructor() {
    this._listeners = new Set();
    this._citizensSeen = false;
    this._viewing = null;
    this.pending = { citizens: false, ruler: false };
  }

  /** Called with `{citizens, ruler, any}` whenever the pending set changes. */
  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  /** The Empire panel shows this tab right now (null: closed) — it counts as read. */
  setViewing(tab, summary = state.summary) {
    this._viewing = tab;
    if (summary) this.update(summary);
  }

  /** @param {object} summary  /api/empire/summary response */
  update(summary) {
    const affordable = (summary.resources?.culture ?? 0) >= (summary.citizen_price ?? Infinity);
    if (!affordable) this._citizensSeen = false;
    else if (this._viewing === 'citizens') this._citizensSeen = true;

    // Stays lit while the ruler has unspent level-up points, whether or not the tab was visited.
    const next = {
      citizens: affordable && !this._citizensSeen,
      ruler: (summary.ruler?.free_points ?? 0) > 0,
    };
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
