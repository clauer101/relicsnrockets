/**
 * Main-menu dock (Burgfried design) — four equal buttons at the bottom
 * center. Each toggles its panel in the shared right-side slot; the button of
 * the open panel is highlighted, also when another panel (e.g. a tower) took
 * the slot over.
 */

import { icon } from './icons.js';

export const DOCK_ITEMS = [
  { id: 'buildings', label: 'Buildings' },
  { id: 'research', label: 'Research' },
  { id: 'army', label: 'Army' },
  { id: 'workshop', label: 'Workshop' },
];

/** Dock buttons that stay hidden until the matching era effect is unlocked. */
const GATED = { army: 'enable_army', workshop: 'enable_workshop' };

export class Dock {
  /**
   * @param {HTMLElement} el
   * @param {import('./overlay_manager.js').OverlayManager} overlays
   */
  constructor(el, overlays) {
    el.innerHTML = DOCK_ITEMS.map((it) => `
      <button type="button" class="dock__btn" data-dock="${it.id}" aria-pressed="false">
        ${icon(it.id, { size: 24 })}<span>${it.label}</span>
      </button>`).join('');
    for (const btn of el.querySelectorAll('[data-dock]')) {
      btn.addEventListener('click', () => overlays.toggle(btn.dataset.dock));
    }
    overlays.onChange((panel) => {
      for (const btn of el.querySelectorAll('[data-dock]')) {
        btn.setAttribute('aria-pressed', String(btn.dataset.dock === panel));
      }
    });
    this.el = el;
    for (const btn of el.querySelectorAll('[data-dock]')) {
      if (GATED[btn.dataset.dock]) btn.hidden = true;
    }
    el.hidden = false;
  }

  /** @param {object} summary  /api/empire/summary response */
  update(summary) {
    for (const [id, effect] of Object.entries(GATED)) {
      const btn = this.el.querySelector(`[data-dock="${id}"]`);
      btn.hidden = !((summary.effects?.[effect] ?? 0) > 0);
    }
  }
}
