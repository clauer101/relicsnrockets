/**
 * Wave timeline of a running battle: one symbol (critter sprite + critter count)
 * per wave that has not started yet, of all armies in the battle. A dot on the
 * fixed 60 s x-axis marks the server's eta_ms exactly; a fine line leads from it
 * to the symbol, which may sit a little aside so symbols do not cover each other.
 * They wander left and disappear when their wave starts; waves further out are
 * counted in "+n".
 *
 * Lives in the overview's battle section below the attack list. On phones with a
 * collapsed overview it moves into the HUD column (#hud-left), right below the
 * strip in the top bar, and hides while a panel is open.
 */

import { escHtml, escAttr } from '../../lib/html.js';
import { drawSpriteThumbs } from '../../lib/sprite_thumbs.js';
import { isPhone } from './collapsible.js';
import { armyColor } from './army_colors.js';

const WINDOW_MS = 60000;
const TICKS_S = [0, 15, 30, 45, 60];
const ICON_W = 24;
const ICON_H = 28;
/** Least distance between two symbols: waves starting together stand side by side. */
const MIN_STEP_PX = 22;
const MIN_STEP_PHONE_PX = 18; // smaller symbols (world.css)

/**
 * Symbol positions for sorted time positions: at least `step` apart, a
 * crowd centered on its times and kept within [0, width].
 * @param {number[]} times
 * @param {number} width
 * @param {number} step  least distance
 * @returns {number[]}
 */
function spreadSymbols(times, width, step) {
  const groups = [];
  const start = (g) => {
    const span = (g.n - 1) * step;
    return Math.max(0, Math.min(g.sum / g.n - span / 2, width - span));
  };
  for (const t of times) {
    let group = { n: 1, sum: t };
    while (groups.length) {
      const prev = groups[groups.length - 1];
      if (start(prev) + prev.n * step <= start(group)) break;
      groups.pop();
      group = { n: prev.n + group.n, sum: prev.sum + group.sum };
    }
    groups.push(group);
  }
  return groups.flatMap((g) => Array.from({ length: g.n }, (_, i) => start(g) + i * step));
}

export class WaveTimeline {
  /**
   * @param {object} d
   * @param {HTMLElement} d.section  battle status card (inline place)
   * @param {HTMLElement} d.column  #hud-left (floating place)
   * @param {import('./overlay_manager.js').OverlayManager} d.overlays
   */
  constructor({ section, column, overlays }) {
    this.section = section;
    this.column = column;
    this.el = document.createElement('div');
    this.el.className = 'wave-tl';
    this.el.hidden = true;
    this.el.setAttribute('role', 'group');
    this.el.setAttribute('aria-label', 'Upcoming waves');
    this.el.innerHTML = `
      <div class="wave-tl__track">
        <div class="wave-tl__axis">
          ${TICKS_S.map((s) => `<span class="wave-tl__tick" style="left:${(s * 1000 / WINDOW_MS) * 100}%"><span>${s ? `${s}s` : 'now'}</span></span>`).join('')}
          <div class="wave-tl__waves"></div>
        </div>
      </div>
      <span class="wave-tl__more"></span>`;
    this.waves = this.el.querySelector('.wave-tl__waves');
    this.more = this.el.querySelector('.wave-tl__more');
    /** key "attack_id:wave_index" → node */
    this.items = new Map();
    this.count = 0;
    this.covered = !!overlays.openPanel;
    overlays.onChange((panel) => {
      this.covered = !!panel;
      this._syncVisibility();
    });
    column.addEventListener('hud:overview-strip', (e) => this._place(e.detail.on));
    this._place(isPhone() && column.querySelector('.hud-overview')?.dataset.collapsed === 'true');
  }

  _place(floating) {
    this.floating = floating;
    this.el.classList.toggle('wave-tl--float', floating);
    (floating ? this.column : this.section).appendChild(this.el);
    this._syncVisibility();
  }

  _syncVisibility() {
    this.el.hidden = !this.count || (this.floating && this.covered);
  }

  /** @param {object[]} queue  server `wave_infos` (sorted by eta_ms); [] hides the timeline */
  update(queue) {
    this.count = queue.length;
    if (!queue.length) {
      this.waves.replaceChildren();
      this.items.clear();
      this.more.textContent = '';
      this._syncVisibility();
      return;
    }
    this._syncVisibility();
    const visible = queue.filter((w) => w.eta_ms <= WINDOW_MS);
    const keys = new Set(visible.map((w) => `${w.attack_id}:${w.wave_index}`));
    for (const [key, item] of this.items) {
      if (keys.has(key)) continue;
      item.remove();
      this.items.delete(key);
    }
    const width = this.waves.clientWidth || 300;
    const times = visible.map((w) => (w.eta_ms / WINDOW_MS) * width);
    const spots = spreadSymbols(times, width, isPhone() ? MIN_STEP_PHONE_PX : MIN_STEP_PX);
    visible.forEach((w, i) => this._placeWave(w, spots[i] - times[i]));
    const later = queue.length - visible.length;
    this.more.textContent = later ? `+${later}` : '';
    this.more.title = later ? `${later} more ${later === 1 ? 'wave' : 'waves'} after ${WINDOW_MS / 1000}s` : '';
  }

  /** @param {number} shiftPx  how far the symbol sits beside its exact time */
  _placeWave(w, shiftPx) {
    const key = `${w.attack_id}:${w.wave_index}`;
    let node = this.items.get(key);
    const isNew = !node;
    if (isNew) {
      node = document.createElement('span');
      node.className = 'wave-tl__wave';
      const label = `${w.army_name ? `${w.army_name}: ` : ''}${w.critter_count}× ${w.critter_name}, wave ${w.wave_index}/${w.total_waves}`;
      node.innerHTML = `
        <svg class="wave-tl__leader" width="1" aria-hidden="true"><line x1="0" y1="0" x2="0" y2="100%"/></svg>
        <span class="wave-tl__figure">
          <canvas class="critter-sprite-canvas" width="${ICON_W}" height="${ICON_H}" data-trim data-animation="${escAttr(w.animation || '')}" data-iid="${escAttr(w.iid)}"></canvas>
          <b>${escHtml(String(w.critter_count))}</b>
        </span>`;
      node.title = label;
      node.setAttribute('aria-label', label);
      this.items.set(key, node);
    }
    node.dataset.army = armyColor(w.attack_id);
    node.style.left = `${(w.eta_ms / WINDOW_MS) * 100}%`;
    node.style.setProperty('--shift', `${shiftPx.toFixed(1)}px`);
    node.querySelector('line').setAttribute('x1', shiftPx.toFixed(1));
    if (!isNew) return;
    this.waves.appendChild(node);
    drawSpriteThumbs(node);
  }
}
