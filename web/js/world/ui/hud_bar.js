/**
 * HUD bar — the always-visible strip at the top of the 3D app.
 *
 * Shows empire name, gold, culture, life and era from the server summary
 * (display only — values come straight from the backend), plus the link to the
 * classic app for features that have not been migrated yet.
 */

import { escHtml } from '../../lib/html.js';
import { ERA_LABEL_EN } from '../../lib/eras.js';
import { fmtRes } from '../../lib/format.js';

export class HudBar {
  /**
   * @param {HTMLElement} el
   * @param {{classicUrl:string, onLogout:Function}} opts
   */
  constructor(el, { classicUrl, onLogout }) {
    this.el = el;
    el.innerHTML = `
      <div class="hud-bar__empire"></div>
      <div class="hud-bar__stats">
        <span class="hud-stat" data-stat="gold" title="Gold">🪙 <b>–</b></span>
        <span class="hud-stat" data-stat="culture" title="Culture">🎭 <b>–</b></span>
        <span class="hud-stat" data-stat="life" title="Life">❤️ <b>–</b></span>
        <span class="hud-stat" data-stat="era" title="Era">⏳ <b>–</b></span>
      </div>
      <nav class="hud-bar__nav">
        <a class="hud-link" href="${escHtml(classicUrl)}" title="Features not yet in the 3D view">Classic view</a>
        <button class="hud-link" type="button" data-action="logout">Log out</button>
      </nav>`;
    el.querySelector('[data-action="logout"]').addEventListener('click', onLogout);
    el.hidden = false;
  }

  /** @param {object} summary  /api/empire/summary response */
  update(summary) {
    const res = summary.resources || {};
    this.el.querySelector('.hud-bar__empire').textContent = summary.name || '';
    this._set('gold', fmtRes(res.gold));
    this._set('culture', fmtRes(res.culture));
    this._set('life', `${Math.round(res.life ?? 0)}${summary.max_life ? ` / ${summary.max_life}` : ''}`);
    this._set('era', ERA_LABEL_EN[summary.current_era] || summary.current_era || '–');
  }

  _set(stat, text) {
    this.el.querySelector(`[data-stat="${stat}"] b`).textContent = text;
  }
}
