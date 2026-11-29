/**
 * Workshop panel (dock) — per-stat upgrades of unlocked towers and critters in
 * the Burgfried design (PanelA "workshop" rows): Towers / Critters tabs, a grid
 * of item cards, and the selected item's stat rows with current → next value
 * and an Upgrade button with the price.
 *
 * Everything comes from GET /api/empire/workshop (server computed); the
 * classic workshop view (views/workshop.js) shows the same data.
 */

import { state } from '../../../state.js';
import { rest } from '../../../rest.js';
import { escHtml, escAttr } from '../../../lib/html.js';
import { eraOf } from '../../../lib/eras.js';
import { fmtRes, fmtWorkshopValue } from '../../../lib/format.js';
import { drawSpriteThumbs } from '../../../lib/sprite_thumbs.js';
import { icon } from '../icons.js';
import { registerDockPanel, apiCall, onStateEvents, LOADING_HTML, lockedHtml, msgHtml } from './dock_panel.js';

const TABS = [
  { id: 'structures', label: 'Towers' },
  { id: 'critters', label: 'Critters' },
];

/** Tab and selection — kept across panel opens. */
const ui = { tab: 'structures', selected: { structures: null, critters: null } };

/** @param {import('../overlay_manager.js').OverlayManager} overlays */
export function registerWorkshopPanel(overlays) {
  registerDockPanel(overlays, 'workshop', { title: 'Workshop', mount: (body) => mountWorkshopPanel(body) });
}

function thumbHtml(item) {
  if (item.kind === 'structure') {
    return item.sprite ? `<span class="ws-thumb" style="background-image:url('/${escAttr(item.sprite)}')"></span>` : '<span class="ws-thumb"></span>';
  }
  return `<span class="ws-thumb"><canvas class="critter-sprite-canvas" data-iid="${escAttr(item.iid)}"
    data-sprite="${item.sprite ? `/${escAttr(item.sprite)}` : ''}" data-animation="${escAttr(item.animation || '')}"></canvas></span>`;
}

function mountWorkshopPanel(body) {
  let data = null;
  let busy = false;
  let error = '';

  const load = async () => {
    try {
      data = await rest.getWorkshop();
    } catch (err) {
      error = err.message;
    }
    render();
  };

  const render = () => {
    if (!data) {
      body.innerHTML = error ? msgHtml(error) : LOADING_HTML;
      return;
    }
    if (!data.unlocked) {
      body.innerHTML = lockedHtml('The Workshop unlocks as your empire progresses. Advance through eras and complete research to unlock upgrades.');
      return;
    }
    const items = data[ui.tab];
    if (!items.some((i) => i.iid === ui.selected[ui.tab])) ui.selected[ui.tab] = items[0]?.iid ?? null;
    const item = items.find((i) => i.iid === ui.selected[ui.tab]);

    body.innerHTML = `
      <div class="segmented" role="tablist" aria-label="Item type">
        ${TABS.map((t) => `<button type="button" role="tab" class="segmented__btn${t.id === ui.tab ? ' is-active' : ''}"
          aria-selected="${t.id === ui.tab}" data-tab="${t.id}">${t.label} (${data[t.id].length})</button>`).join('')}
      </div>
      ${items.length ? `
      <div class="ws-grid">
        ${items.map((i) => `
          <button type="button" class="ws-card${i.iid === item?.iid ? ' is-selected' : ''}" data-iid="${escAttr(i.iid)}"
              aria-pressed="${i.iid === item?.iid}">
            ${thumbHtml(i)}
            <span class="ws-card__name">${escHtml(i.name || i.iid)}</span>
            ${i.upgrade_level ? `<span class="ws-card__lvl">⬆${i.upgrade_level}</span>` : ''}
          </button>`).join('')}
      </div>
      ${item ? detailHtml(item, busy) : ''}
      ${msgHtml(error)}`
      : '<p class="muted">Nothing unlocked yet.</p>'}`;

    drawSpriteThumbs(body);
    body.querySelectorAll('[data-tab]').forEach((btn) => btn.addEventListener('click', () => {
      ui.tab = btn.dataset.tab;
      error = '';
      render();
    }));
    body.querySelectorAll('.ws-card').forEach((btn) => btn.addEventListener('click', () => {
      ui.selected[ui.tab] = btn.dataset.iid;
      error = '';
      render();
    }));
    body.querySelectorAll('[data-upgrade]').forEach((btn) => btn.addEventListener('click', async () => {
      busy = true;
      error = '';
      render();
      try {
        await apiCall(rest.buyItemUpgrade(item.iid, btn.dataset.upgrade));
        rest.getSummary().catch(() => {}); // HUD gold
        data = await rest.getWorkshop();
      } catch (err) {
        error = err.message;
      }
      busy = false;
      render();
    }));
  };

  // Gold decides which buttons are affordable: refresh the rows when it changes
  let lastGold = state.summary?.resources?.gold;
  const off = onStateEvents(['state:summary'], (s) => {
    const gold = s?.resources?.gold;
    if (gold === lastGold || busy) return;
    lastGold = gold;
    load();
  });
  render();
  load();
  return off;
}

function detailHtml(item, busy) {
  const era = eraOf(item.era_index);
  return `
    <div class="ws-detail">
      <div class="tower-head">
        ${thumbHtml(item)}
        <div>
          <div class="ws-detail__name">${escHtml(item.name || item.iid)}</div>
          <div class="muted"><span class="era-badge">${era.roman}</span> ${escHtml(era.label)}</div>
          <div class="upgrade-badge">${item.upgrade_level ? `⬆ ${item.upgrade_level} upgrade${item.upgrade_level !== 1 ? 's' : ''}` : 'No upgrades yet'}</div>
        </div>
      </div>
      <ul class="ws-stats">
        ${item.stats.map((s) => `
          <li class="ws-stat">
            <div class="ws-stat__text">
              <span class="ws-stat__label">${escHtml(s.label)}${s.level ? ` <span class="era-badge">Lv ${s.level}</span>` : ''}</span>
              <span class="muted">${s.value != null ? `${fmtWorkshopValue(s.value)} ${s.unit}` : '—'}${s.next_value != null ? ` <span class="ws-stat__next">→ ${fmtWorkshopValue(s.next_value)} ${s.unit}</span>` : ''}</span>
            </div>
            ${s.maxed ? '<span class="muted">Maxed</span>' : item.price > 0 ? `
            <button type="button" class="btn btn--sm" data-upgrade="${s.stat}"${item.can_afford && !busy ? '' : ' disabled'}
                title="${item.can_afford ? `Upgrade ${escAttr(s.label)}` : 'Not enough gold'}">
              Upgrade · ${icon('gold', { size: 13 })} <span class="${item.can_afford ? '' : 'text-danger'}">${fmtRes(item.price)}</span>
            </button>` : ''}
          </li>`).join('')}
      </ul>
      <p class="muted ws-hint">Each upgrade raises the price of the next one for this ${item.kind === 'structure' ? 'tower' : 'critter'}.</p>
    </div>`;
}
