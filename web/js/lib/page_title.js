/**
 * Shell-level page title + resource bar manager.
 * Owns #page-header in index.html — all views call pageTitle.set() in enter().
 */

import { eventBus } from '../events.js';
import { isGameFrozen } from './game_state.js';
import { fmtRes, fmtRate } from './format.js';

let _tickTimer = null;
let _summary = null;
let _tickTs = null;

// Live amount followed by the hourly gain in small parentheses
function _setIncomeResource(el, icon, value, perHour) {
  if (!el.firstElementChild) el.innerHTML = '<span></span> <small class="title-rate"></small>';
  const [amount, rate] = el.children;
  amount.innerHTML = icon + ' ' + fmtRes(value);
  rate.textContent = `(+${fmtRate(perHour)}/h)`;
}

function _tick() {
  if (!_summary || !_tickTs) return;
  const elapsedS = isGameFrozen() ? 0 : (Date.now() - _tickTs) / 1000;
  const res = _summary.resources || {};
  const income = _summary.income_per_hour || {};
  const gold = (res.gold || 0) + ((income.gold || 0) / 3600) * elapsedS;
  const culture = (res.culture || 0) + ((income.culture || 0) / 3600) * elapsedS;
  const life = Math.min((res.life || 0) + ((income.life || 0) / 3600) * elapsedS, _summary.max_life ?? Infinity);
  const g = document.querySelector('#page-header .title-gold');
  const c = document.querySelector('#page-header .title-culture');
  const l = document.querySelector('#page-header .title-life');
  if (g) _setIncomeResource(g, '💰', gold, income.gold);
  if (c) _setIncomeResource(c, '🎭', culture, income.culture);
  if (l) _setIncomeResource(l, '<span style="color:#e05c5c">❤</span>', life, income.life);
}

function _onSummary(summary) {
  _summary = summary;
  _tickTs = Date.now();
  _tick();
  if (!_tickTimer) _tickTimer = setInterval(_tick, 1000);
}

export const pageTitle = {
  /** Call once at app startup */
  init() {
    eventBus.on('state:summary', _onSummary);
    // Optimistic update until the next summary arrives
    eventBus.on('ui:gold:spend', (amount) => {
      if (!_summary?.resources) return;
      _summary.resources.gold = Math.max(0, _summary.resources.gold - amount);
      _tick();
    });
  },

  /**
   * @param {string} text - title text incl. emoji
   * @param {{ id?: string, title?: string, onClick: Function }|null} [btn]
   */
  set(text, btn) {
    const textEl = document.getElementById('page-header-text');
    // Button may have had its id changed by a previous view — find it by class
    const btnEl = document.querySelector('#main-col .prod-info-btn');
    if (textEl) textEl.textContent = text;
    if (btnEl) {
      btnEl.id = 'page-header-btn';
      if (btn) {
        btnEl.style.display = '';
        if (btn.id) btnEl.id = btn.id;
        btnEl.title = btn.title || '';
        btnEl.onclick = btn.onClick;
      } else {
        btnEl.style.display = 'none';
        btnEl.onclick = null;
      }
    }
  },
};
