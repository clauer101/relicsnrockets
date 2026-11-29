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
    el.hidden = false;
  }
}
