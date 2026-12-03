/**
 * Rankings panel · Trophies tab — the persistent achievements: a tile grid
 * (earned highlighted, locked dimmed) and a detail view per trophy with
 * condition, progress and bonus, navigable with the arrows / arrow keys.
 * Data: GET /api/empire/trophies (server-computed progress).
 */

import { rest } from '../../../rest.js';
import { escHtml, escAttr } from '../../../lib/html.js';
import { fmtEffectRow, fmtTrophyCondition, fmtTrophyProgress, trophyProgressPct } from '../../../lib/format.js';
import { LOADING_HTML, msgHtml } from './dock_panel.js';

const image = (t, cls) => (t.image
  ? `<img class="${cls}" src="/${escAttr(t.image)}" alt="" loading="lazy">`
  : `<span class="${cls} trophy-fallback" aria-hidden="true">🏆</span>`);

/** @param {HTMLElement} el */
export function mountTrophiesTab(el) {
  let trophies = null;
  let error = '';
  let idx = null; // open trophy (detail view), null = grid
  let alive = true;

  const render = () => {
    if (!trophies) {
      el.innerHTML = error ? msgHtml(error) : LOADING_HTML;
      return;
    }
    if (!trophies.length) {
      el.innerHTML = '<p class="muted">No trophies defined yet.</p>';
      return;
    }
    el.innerHTML = idx === null ? gridHtml(trophies) : detailHtml(trophies, idx);
    if (idx === null) {
      el.querySelectorAll('[data-trophy]').forEach((b) => b.addEventListener('click', () => {
        idx = Number(b.dataset.trophy);
        render();
        el.querySelector('[data-action="back"]')?.focus();
      }));
    } else {
      const go = (delta) => {
        idx = (idx + delta + trophies.length) % trophies.length;
        render();
        el.querySelector(`[data-action="${delta < 0 ? 'prev' : 'next'}"]`)?.focus();
      };
      el.querySelector('[data-action="back"]').addEventListener('click', () => { idx = null; render(); });
      el.querySelector('[data-action="prev"]').addEventListener('click', () => go(-1));
      el.querySelector('[data-action="next"]').addEventListener('click', () => go(1));
    }
  };

  const onKey = (e) => {
    if (idx === null || !el.isConnected) return;
    if (e.key === 'ArrowRight') el.querySelector('[data-action="next"]')?.click();
    else if (e.key === 'ArrowLeft') el.querySelector('[data-action="prev"]')?.click();
  };
  document.addEventListener('keydown', onKey);

  render();
  rest.getTrophies()
    .then((resp) => { trophies = resp?.trophies ?? []; })
    .catch((err) => { error = err.message || 'Failed to load trophies'; })
    .finally(() => { if (alive) render(); });
  return () => {
    alive = false;
    document.removeEventListener('keydown', onKey);
  };
}

function gridHtml(trophies) {
  const earned = trophies.filter((t) => t.earned).length;
  return `
    <div class="emp-sub"><b>Trophies</b> <span class="muted">${earned} / ${trophies.length} earned · they persist across seasons</span></div>
    <div class="trophy-grid">
      ${trophies.map((t, i) => `
        <button type="button" class="trophy-tile${t.earned ? '' : ' is-locked'}" data-trophy="${i}"
            aria-label="${escAttr(t.name)}${t.earned ? ', earned' : ', locked'}">
          ${image(t, 'trophy-tile__img')}
          <span class="trophy-tile__name">${escHtml(t.name)}${Object.keys(t.effects || {}).length ? ' <span class="trophy-tile__bonus" title="Grants a bonus">◆</span>' : ''}</span>
        </button>`).join('')}
    </div>`;
}

function detailHtml(trophies, idx) {
  const t = trophies[idx];
  const bonus = Object.entries(t.effects || {}).map(([k, v]) => `<div class="trophy-bonus">${fmtEffectRow(k, v)}</div>`).join('');
  const progress = t.earned ? '✅' : fmtTrophyProgress(t.progress_current, t.progress_target);
  return `
    <div class="trophy-detail">
      <div class="trophy-detail__nav">
        <button type="button" class="btn btn--sm" data-action="back">‹ All trophies</button>
        <span class="muted">${idx + 1} / ${trophies.length}</span>
        <span class="trophy-detail__arrows">
          <button type="button" class="btn btn--sm" data-action="prev" aria-label="Previous trophy">‹</button>
          <button type="button" class="btn btn--sm" data-action="next" aria-label="Next trophy">›</button>
        </span>
      </div>
      <div class="trophy-detail__body">
        ${image(t, 'trophy-detail__img')}
        <div class="trophy-detail__text">
          <h3 class="trophy-detail__name">${escHtml(t.name)}</h3>
          <div class="${t.earned ? 'trophy-earned' : 'muted'}">${t.earned && t.earned_at ? `✓ Earned ${new Date(t.earned_at * 1000).toLocaleDateString()}` : t.earned ? '✓ Earned' : 'Locked'}</div>
          <p>${escHtml(t.description || '')}</p>
          <div class="muted">Condition: ${escHtml(fmtTrophyCondition(t.condition))}${progress ? ` (${escHtml(progress)})` : ''}</div>
          ${!t.earned && t.progress_target ? `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(trophyProgressPct(t))}"><span class="bar__fill" style="width:${trophyProgressPct(t).toFixed(1)}%"></span></div>` : ''}
          ${bonus ? `<div class="emp-sub"><b>Bonus</b></div>${bonus}` : ''}
        </div>
      </div>
    </div>`;
}
