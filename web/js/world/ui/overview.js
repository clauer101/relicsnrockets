/**
 * Overview (Burgfried design "Status tile"): ONE card in the top-left column
 * with the active research and building (a click opens the matching panel) and,
 * below them, the battle section (#hud-battle, filled by battle_status.js:
 * threat summary, timeline, incoming armies, own attacks).
 *
 * Collapsed on phones the card turns into a strip docked in the top bar: a chip
 * per queue (dot: idle / active), the incoming-attack pill (count, next arrival)
 * and the own-attack pill; a tap expands the card again. On wider screens a
 * collapsed card keeps just its header. Phones start collapsed.
 *
 * Progress comes from lib/queue_progress.js (shared with the classic queue
 * views); between summary updates the bars tick locally and the next summary
 * overwrites them.
 */

import { eventBus } from '../../events.js';
import { state } from '../../state.js';
import { escHtml } from '../../lib/html.js';
import { fmtSecs, fmtCountdown } from '../../lib/format.js';
import { isGameFrozen } from '../../lib/game_state.js';
import { activeQueueItem, effortPct } from '../../lib/queue_progress.js';
import { icon } from './icons.js';
import { makeCollapsible, isPhone } from './collapsible.js';

const ROWS = [
  { queue: 'research', label: 'Research', color: '#9fc3e0' },
  { queue: 'buildings', label: 'Building', color: '#c8a165' },
];
const TICK_MS = 1000;
/** Height the collapsed strip adds to the phone top bar (strip + gap). */
const STRIP_EXTRA = '42px';

export class Overview {
  /**
   * @param {HTMLElement} column  #hud-left
   * @param {import('./overlay_manager.js').OverlayManager} overlays
   */
  constructor(column, overlays) {
    this.el = document.createElement('section');
    this.el.className = 'hud-card hud-overview';
    this.el.innerHTML = `
      <div class="hud-card__head">
        <h2 class="hud-card__title">Overview</h2>
        <button type="button" class="hud-card__toggle">${icon('chevron', { size: 18 })}</button>
      </div>
      <div class="hud-progress">
      ${ROWS.map((r) => `
        <button type="button" class="hud-act" data-progress="${r.queue}" style="--c:${r.color}">
          <span class="hud-act__icon">${icon(r.queue, { size: 16 })}</span>
          <span class="hud-act__text">
            <span class="hud-act__label">${r.label}</span>
            <span class="hud-act__name" data-f="name">Idle</span>
          </span>
          <span class="hud-act__side" data-f="side">Start ›</span>
          <span class="hud-act__bar"><span data-f="bar"></span></span>
        </button>`).join('')}
      </div>
      <div class="hud-overview__battle" id="hud-battle"></div>`;
    column.prepend(this.el);

    // The collapsed phone strip lives in the top bar
    this.bar = document.getElementById('hud-bar');
    this.strip = document.createElement('button');
    this.strip.type = 'button';
    this.strip.className = 'hud-strip';
    this.strip.setAttribute('aria-label', 'Show overview');
    this.strip.innerHTML = `
      ${ROWS.map((r) => `<span class="hud-strip__chip" data-chip="${r.queue}" style="--c:${r.color}"><span class="hud-strip__fill"><span data-f="fill"></span></span>${icon(r.queue, { size: 13 })}<span class="hud-strip__time" data-f="time"></span><span class="hud-strip__dot"></span></span>`).join('')}
      <span class="hud-strip__alert" data-f="alert" hidden><span class="hud-strip__pulse"></span><b data-f="alert-n"></b><span data-f="alert-next"></span></span>
      <span class="hud-strip__own" data-f="own" hidden>${icon('arrow', { size: 11 })}<span data-f="own-next"></span></span>
      <span class="hud-strip__chevron">${icon('chevron', { size: 16 })}</span>`;
    this.bar?.append(this.strip);

    const collapsible = makeCollapsible(this.el, {
      anySize: true,
      startCollapsed: isPhone(),
      onChange: (collapsed) => {
        this._onCollapsed(collapsed);
        // Phones: expanding the overview folds the open big panel (research, army, …) away
        if (!collapsed && isPhone() && overlays.openPanel) overlays.close(overlays.openPanel);
      },
    });
    this.strip.addEventListener('click', () => collapsible.expand());
    // Phones: opening any other panel (research, army, settings, …) folds the overview up
    overlays.onChange((panel) => {
      if (panel && isPhone()) collapsible.collapse();
    });
    // The battle section asks for a collapse via 'hud:collapse' (Fight now). Phones only:
    // on desktop the overview stays open while the battle starts.
    this.el.addEventListener('hud:collapse', () => { if (isPhone()) collapsible.collapse(); });
    this.el.addEventListener('hud:attack-summary', (e) => this._setAttacks(e.detail));
    window.matchMedia?.('(max-width: 640px)').addEventListener('change', () => this._onCollapsed(this.el.dataset.collapsed === 'true'));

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

  /** The strip shows (and the top bar grows) only for a collapsed card on phones. */
  _onCollapsed(collapsed) {
    const on = collapsed && isPhone();
    if (this.bar) this.bar.dataset.strip = on ? 'on' : 'off';
    document.documentElement.style.setProperty('--hud-extra', on ? STRIP_EXTRA : '0px');
    // The wave timeline moves out of the folded card (ui/wave_timeline.js)
    this.el.parentElement?.dispatchEvent(new CustomEvent('hud:overview-strip', { detail: { on } }));
  }

  /** Attack summary of the battle section: incoming count and next arrival, own next arrival. */
  _setAttacks({ incoming, outgoing, nextIn, nextOut }) {
    const set = (f, text) => { this.strip.querySelector(`[data-f="${f}"]`).textContent = text; };
    const alert = this.strip.querySelector('[data-f="alert"]');
    alert.hidden = !incoming;
    set('alert-n', incoming || '');
    set('alert-next', nextIn == null ? '' : fmtCountdown(nextIn));
    const own = this.strip.querySelector('[data-f="own"]');
    own.hidden = !outgoing;
    set('own-next', nextOut == null ? '' : fmtCountdown(nextOut));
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
      const chip = this.strip.querySelector(`[data-chip="${queue}"]`);
      chip.dataset.active = String(!!a);
      row.dataset.active = String(!!a);
      if (!a) {
        row.querySelector('[data-f="name"]').textContent = 'Idle';
        row.querySelector('[data-f="side"]').textContent = 'Start ›';
        row.querySelector('[data-f="bar"]').style.width = '0%';
        chip.querySelector('[data-f="fill"]').style.width = '0%';
        chip.querySelector('[data-f="time"]').textContent = '';
        continue;
      }
      const remainSecs = Math.max(0, a.remainSecs - elapsed);
      const pct = a.multiplier > 0 ? effortPct(a.fullEffort, remainSecs * a.multiplier) : a.pct;
      row.querySelector('[data-f="name"]').innerHTML = escHtml(a.name);
      row.querySelector('[data-f="side"]').textContent = fmtSecs(remainSecs);
      row.querySelector('[data-f="bar"]').style.width = `${pct.toFixed(1)}%`;
      chip.querySelector('[data-f="fill"]').style.width = `${pct.toFixed(1)}%`;
      chip.querySelector('[data-f="time"]').textContent = fmtCountdown(remainSecs);
    }
  }
}
