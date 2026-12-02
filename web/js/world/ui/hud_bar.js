/**
 * HUD status ribbon — the always-visible strip at the top of the 3D app
 * (Burgfried design, docs: tasks/3D_MAP_MIGRATION.md "HUD v2").
 *
 * Era crest, empire name and era, gold / culture / life from the server
 * summary (display only — values come straight from the backend), plus the
 * round Tech tree and Settings buttons that toggle their panels. The crest and
 * the empire name open the empire panel (era, ruler, citizens, trophies).
 */

import { ERA_LABEL_EN, ERA_ROMAN } from '../../lib/eras.js';
import { fmtRes } from '../../lib/format.js';
import { icon } from './icons.js';

/** Round ribbon buttons → the panel each one toggles. */
const NAV = [
  { action: 'techtree', label: 'Tech tree' },
  { action: 'settings', label: 'Settings' },
];

export class HudBar {
  /**
   * @param {HTMLElement} el
   * @param {import('./overlay_manager.js').OverlayManager} overlays
   */
  constructor(el, overlays) {
    this.el = el;
    el.innerHTML = `
      <div class="hud-bar__brand">
        <button type="button" class="hud-bar__crest" data-f="crest" data-open="empire" aria-pressed="false"
          aria-label="Empire: era effects, ruler, citizens and trophies" title="Empire">–</button>
        <div class="hud-bar__titles">
          <button type="button" class="hud-bar__empire" data-open="empire" aria-pressed="false" title="Empire"></button>
          <div class="hud-bar__era hud-stat" data-stat="era"><b>–</b></div>
        </div>
      </div>
      <div class="hud-bar__sep" aria-hidden="true"></div>
      <div class="hud-bar__stats">
        ${pill('gold', 'Gold')}
        ${pill('culture', 'Culture')}
        ${pill('life', 'Lives')}
      </div>
      <nav class="hud-bar__nav" aria-label="Empire">
        ${NAV.map((n) => `<button type="button" class="hud-round" data-action="${n.action}" aria-label="${n.label}" aria-pressed="false" title="${n.label}">${icon(n.action)}</button>`).join('')}
      </nav>`;
    for (const { action } of NAV) {
      el.querySelector(`[data-action="${action}"]`).addEventListener('click', () => overlays.toggle(action));
    }
    el.querySelectorAll('[data-open]').forEach((btn) =>
      btn.addEventListener('click', () => overlays.toggle(btn.dataset.open)));
    overlays.onChange((panel) => {
      for (const { action } of NAV) {
        el.querySelector(`[data-action="${action}"]`).setAttribute('aria-pressed', String(panel === action));
      }
      el.querySelectorAll('[data-open]').forEach((btn) => btn.setAttribute('aria-pressed', String(panel === btn.dataset.open)));
    });
    el.hidden = false;
  }

  /** @param {object} summary  /api/empire/summary response */
  update(summary) {
    const res = summary.resources || {};
    const era = summary.current_era;
    this.el.querySelector('.hud-bar__empire').textContent = summary.name || '';
    this.el.querySelector('[data-f="crest"]').textContent = ERA_ROMAN[era] || '–';
    this._set('era', ERA_LABEL_EN[era] || era || '–');
    this._set('gold', fmtRes(res.gold));
    this._set('culture', fmtRes(res.culture));
    this._set('life', `${Math.round(res.life ?? 0)}${summary.max_life ? ` / ${summary.max_life}` : ''}`);
  }

  _set(stat, text) {
    this.el.querySelector(`[data-stat="${stat}"] b`).textContent = text;
  }
}

function pill(stat, label) {
  return `<span class="hud-stat hud-pill hud-pill--${stat}" data-stat="${stat}" title="${label}">${icon(stat, { size: 18 })}<b>–</b><span class="hud-pill__label">${label}</span></span>`;
}
