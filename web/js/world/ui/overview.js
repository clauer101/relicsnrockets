/**
 * Overview column, top left (Burgfried design): the PROGRESS card with the
 * active research and building. A click opens the matching panel. The battle
 * status widget (incoming attack) sits next to it in the same column. On
 * phones the card starts collapsed (icon + bar per row, the item name and the remaining time on the bar),
 * see collapsible.js.
 *
 * Progress comes from lib/queue_progress.js (shared with the classic queue
 * views); between summary updates the bars tick locally and the next summary
 * overwrites them.
 */

import { eventBus } from '../../events.js';
import { state } from '../../state.js';
import { escHtml } from '../../lib/html.js';
import { fmtSecs } from '../../lib/format.js';
import { isGameFrozen } from '../../lib/game_state.js';
import { activeQueueItem, effortPct } from '../../lib/queue_progress.js';
import { icon } from './icons.js';
import { makeCollapsible } from './collapsible.js';

const ROWS = [
  { queue: 'research', label: 'Research' },
  { queue: 'buildings', label: 'Building' },
];
const TICK_MS = 1000;

export class Overview {
  /**
   * @param {HTMLElement} column  #hud-left
   * @param {import('./overlay_manager.js').OverlayManager} overlays
   */
  constructor(column, overlays) {
    this.el = document.createElement('section');
    this.el.className = 'hud-card hud-progress';
    this.el.innerHTML = `
      <div class="hud-card__head">
        <h2 class="hud-card__title">Progress</h2>
        <button type="button" class="hud-card__toggle">${icon('chevron', { size: 18 })}</button>
      </div>
      ${ROWS.map((r) => `
        <button type="button" class="hud-progress__row" data-progress="${r.queue}">
          <span class="hud-progress__icon">${icon(r.queue, { size: 18 })}</span>
          <span class="hud-progress__body">
            <span class="hud-progress__line">
              <span><span class="muted">${r.label} ·</span> <span data-f="name">idle</span></span>
              <span data-f="pct"></span>
            </span>
            <span class="bar bar--${r.queue}"><span class="bar__fill" data-f="bar"></span><span class="bar__label"><span data-f="label"></span><span data-f="label-time"></span></span></span>
            <span class="hud-progress__time muted" data-f="time"></span>
          </span>
        </button>`).join('')}`;
    column.prepend(this.el);
    makeCollapsible(this.el);
    for (const btn of this.el.querySelectorAll('[data-progress]')) {
      btn.addEventListener('click', () => overlays.toggle(btn.dataset.progress));
    }
    /** Active items as of the last summary, with the time they were received. */
    this._active = {};
    this._at = 0;
    eventBus.on('state:summary', () => this.update());
    eventBus.on('state:items', () => this.update());
    setInterval(() => this._tick(), TICK_MS);
    this.update();
  }

  update() {
    this._at = performance.now();
    for (const { queue } of ROWS) {
      this._active[queue] = activeQueueItem(state.summary, state.items, queue);
    }
    this._tick();
  }

  _tick() {
    // A frozen game (season end) does not progress: show the last server values.
    const elapsed = isGameFrozen() ? 0 : (performance.now() - this._at) / 1000;
    for (const { queue } of ROWS) {
      const row = this.el.querySelector(`[data-progress="${queue}"]`);
      const a = this._active[queue];
      if (!a) {
        row.querySelector('[data-f="name"]').textContent = 'idle';
        row.querySelector('[data-f="label"]').textContent = 'idle';
        row.querySelector('[data-f="label-time"]').textContent = '';
        row.querySelector('[data-f="pct"]').textContent = '';
        row.querySelector('[data-f="time"]').textContent = '';
        row.querySelector('[data-f="bar"]').style.width = '0%';
        continue;
      }
      const remainSecs = Math.max(0, a.remainSecs - elapsed);
      const pct = a.multiplier > 0 ? effortPct(a.fullEffort, remainSecs * a.multiplier) : a.pct;
      row.querySelector('[data-f="name"]').innerHTML = escHtml(a.name);
      row.querySelector('[data-f="label"]').textContent = a.name;
      row.querySelector('[data-f="label-time"]').textContent = fmtSecs(remainSecs);
      row.querySelector('[data-f="pct"]').textContent = `${Math.floor(pct)} %`;
      row.querySelector('[data-f="time"]').textContent = `${fmtSecs(remainSecs)} left`;
      row.querySelector('[data-f="bar"]').style.width = `${pct.toFixed(1)}%`;
    }
  }
}
