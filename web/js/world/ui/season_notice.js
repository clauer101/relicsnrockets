/**
 * Season notice — the strip under the ribbon that announces the end of a season:
 * the end rally (who built the wonder, who leads, time left), the winner, and the
 * countdown to the next season. Texts and phases: lib/season_notice.js.
 *
 * It sits between the ribbon and the overview column, so it publishes its height
 * as `--notice-h` for the column to move down by.
 */

import { seasonNotice } from '../../lib/season_notice.js';
import { setArmyTarget } from './overlays/army_panel.js';

export class SeasonNotice {
  /** @param {import('./overlay_manager.js').OverlayManager} overlays */
  constructor(overlays) {
    this.overlays = overlays;
    this._summary = null;
    this._receivedAt = 0;
    this._html = '';
    this.el = document.createElement('div');
    this.el.id = 'season-notice';
    this.el.setAttribute('role', 'status');
    this.el.hidden = true;
    document.body.append(this.el);
    this.el.addEventListener('click', (e) => this._onClick(e));
    setInterval(() => this._render(), 1000);
    window.addEventListener('resize', () => { if (!this.el.hidden) this._publishHeight(); });
  }

  /** @param {object} summary  /api/empire/summary response */
  update(summary) {
    if (summary !== this._summary) {
      this._summary = summary;
      this._receivedAt = Date.now();
    }
    this._render();
  }

  _render() {
    const notice = this._summary
      ? seasonNotice(this._summary, { now: Date.now(), receivedAt: this._receivedAt })
      : null;
    if (!notice) {
      if (!this.el.hidden) this._hide();
      return;
    }
    this.el.dataset.phase = notice.phase;
    if (notice.html !== this._html) {
      this._html = notice.html;
      this.el.innerHTML = notice.html;
    }
    if (this.el.hidden) {
      this.el.hidden = false;
      this._publishHeight();
    }
  }

  _hide() {
    this.el.hidden = true;
    this._html = '';
    this.el.innerHTML = '';
    document.documentElement.style.setProperty('--notice-h', '0px');
  }

  /** Height after layout; a wrapped text on a phone is taller than one line. */
  _publishHeight() {
    requestAnimationFrame(() => {
      document.documentElement.style.setProperty('--notice-h', `${this.el.hidden ? 0 : this.el.offsetHeight}px`);
    });
  }

  _onClick(e) {
    const attack = e.target.closest('[data-attack-uid]');
    if (attack) {
      setArmyTarget(attack.dataset.attackName || '');
      this.overlays.open('army');
      return;
    }
    if (e.target.closest('[data-open="season"]')) this.overlays.open('rankings', { tab: 'season' });
  }
}
