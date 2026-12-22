/**
 * HUD status ribbon — the always-visible strip at the top of the 3D app
 * (Burgfried design, docs: tasks/3D_MAP_MIGRATION.md "HUD v2").
 *
 * Era crest, empire name and era, gold / culture / life from the server
 * summary (gold, culture and life count up with the income_per_hour it sends), plus the
 * round Tech tree and Settings buttons that toggle their panels. The crest and
 * the empire name open the empire panel (citizens, artifacts, ruler). The artifact icons
 * behind the name (one per artifact, a count above three) open it at the artifacts.
 */

import { ERA_LABEL_EN, ERA_ROMAN } from '../../lib/eras.js';
import { fmtRes, fmtRate } from '../../lib/format.js';
import { isGameFrozen, setEndRally, setSeasonResetActive } from '../../lib/game_state.js';
import { icon } from './icons.js';
import { artifactIconHtml } from '../../lib/artifact_icon.js';
import { empireBadges, badgeDotHtml } from './empire_badges.js';

/** Round ribbon buttons → the panel each one toggles. */
const NAV = [
  { action: 'messages', label: 'Messages', panel: 'messages' },
  { action: 'rankings', label: 'Rankings', panel: 'rankings' },
  { action: 'settings', label: 'Settings', panel: 'settings' },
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
          aria-label="Empire: citizens, artifacts and ruler" title="Empire">–</button>
        <div class="hud-bar__titles">
          <div class="hud-bar__name">
            <button type="button" class="hud-bar__empire" data-open="empire" aria-pressed="false" title="Empire"><span data-f="empire-name"></span>${badgeDotHtml('empire')}</button>
            <button type="button" class="hud-bar__artifacts" data-f="artifacts" hidden></button>
          </div>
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
    for (const { action, panel } of NAV) {
      el.querySelector(`[data-action="${action}"]`).addEventListener('click', () => overlays.toggle(panel));
    }
    this.msgBtn = el.querySelector('[data-action="messages"]');
    this.msgBtn.insertAdjacentHTML('beforeend', '<span class="hud-round__badge" hidden></span>');
    this.msgBtn.hidden = true; // unlocked by the Bulletin Board (enable_messages)
    el.querySelectorAll('[data-open]').forEach((btn) =>
      btn.addEventListener('click', () => overlays.toggle(btn.dataset.open)));
    el.querySelector('[data-f="artifacts"]').addEventListener('click', () => overlays.open('empire', { section: 'artifacts' }));
    overlays.onChange((panel) => {
      for (const { action, panel: target } of NAV) {
        el.querySelector(`[data-action="${action}"]`).setAttribute('aria-pressed', String(panel === target));
      }
      el.querySelectorAll('[data-open]').forEach((btn) => btn.setAttribute('aria-pressed', String(panel === btn.dataset.open)));
    });
    const dot = el.querySelector('[data-badge="empire"]');
    const paint = () => {
      const { citizens, ruler } = empireBadges.pending;
      const news = [citizens && 'new citizen available', ruler && 'ruler level up'].filter(Boolean);
      dot.hidden = news.length === 0;
      this.el.querySelector('.hud-bar__empire').title = ['Empire', news.join(', ')].filter(Boolean).join(' — ');
    };
    empireBadges.onChange(paint);
    paint();
    el.hidden = false;
    this._summary = null;
    this._summaryTs = 0;
    setInterval(() => this._tick(), 1000);
    // Opening the messages panel marks reports read: clear the badge now, not at the next summary poll
    window.addEventListener('messages-read', () => {
      if (this._summary) this._summary.unread_messages = 0;
      this.msgBtn.querySelector('.hud-round__badge').hidden = true;
    });
  }

  /** @param {object} summary  /api/empire/summary response */
  update(summary) {
    // The same object again is an optimistic local change: keep counting from its arrival
    if (summary !== this._summary) {
      this._summary = summary;
      this._summaryTs = Date.now();
      if (summary.end_rally) setEndRally(summary.end_rally);
      setSeasonResetActive(!!summary.game_frozen);
    }
    const era = summary.current_era;
    this.el.querySelector('[data-f="empire-name"]').textContent = summary.name || '';
    this.el.querySelector('[data-f="crest"]').textContent = ERA_ROMAN[era] || '–';
    this._paintArtifacts(summary);
    this._set('era', ERA_LABEL_EN[era] || era || '–');
    this._tick();
    this.msgBtn.hidden = !((summary.effects?.enable_messages ?? 0) > 0);
    const unread = summary.unread_messages || 0;
    const badge = this.msgBtn.querySelector('.hud-round__badge');
    badge.hidden = unread === 0;
    badge.textContent = unread > 9 ? '9+' : String(unread);
  }

  /** @param {object} summary  one mark per owned artifact (blue: protected), a count above three */
  _paintArtifacts(summary) {
    const owned = summary.artifacts || [];
    const btn = this.el.querySelector('[data-f="artifacts"]');
    btn.hidden = owned.length === 0;
    btn.innerHTML = owned.length > 3
      ? `${artifactIconHtml({ size: 21 })}<span class="hud-bar__artifact-count">${owned.length}</span>`
      : owned.map((iid) => artifactIconHtml({ isProtected: !!summary.artifact_protected?.[iid], size: 21 })).join('');
    const label = `${owned.length} artifact${owned.length === 1 ? '' : 's'}`;
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }

  /** Live amounts plus the hourly gain. */
  _tick() {
    if (!this._summary) return;
    const hours = isGameFrozen() ? 0 : (Date.now() - this._summaryTs) / 3600000;
    const max = this._summary.max_life;
    for (const stat of ['gold', 'culture', 'life']) {
      const perHour = this._summary.income_per_hour?.[stat] ?? 0;
      const value = (this._summary.resources?.[stat] ?? 0) + perHour * hours;
      this._set(stat, stat === 'life'
        ? `${Math.floor(Math.min(value, max ?? Infinity))}${max ? ` / ${max}` : ''}`
        : fmtRes(value));
      this.el.querySelector(`[data-stat="${stat}"] small`).textContent = `(+${fmtRate(perHour)}/h)`;
    }
  }

  _set(stat, text) {
    this.el.querySelector(`[data-stat="${stat}"] b`).textContent = text;
  }
}

function pill(stat, label) {
  return `<span class="hud-stat hud-pill hud-pill--${stat}" data-stat="${stat}" title="${label}">${icon(stat, { size: 18 })}<b>–</b><small class="hud-pill__rate"></small><span class="hud-pill__label">${label}</span></span>`;
}
