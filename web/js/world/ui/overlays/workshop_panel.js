/**
 * Workshop panel (dock) — per-stat upgrades of unlocked towers and critters in
 * the Burgfried design. Two views inside the panel:
 *   overview  two columns (Towers | Critters) of item tiles, one separator per
 *             era shared by both columns, newest era first
 *   detail    one item: its stat rows with current → next value and an Upgrade
 *             button with the price; the back arrow returns to the overview
 *
 * Everything comes from GET /api/empire/workshop (server computed); the
 * classic workshop view (views/workshop.js) shows the same data.
 */

import { state } from '../../../state.js';
import { rest } from '../../../rest.js';
import { escHtml, escAttr } from '../../../lib/html.js';
import { eraOf } from '../../../lib/eras.js';
import { groupByEra } from '../../../lib/workshop_model.js';
import { fmtRes, fmtWorkshopValue } from '../../../lib/format.js';
import { drawSpriteThumbs } from '../../../lib/sprite_thumbs.js';
import { renderUrl } from '../../../lib/render_image.js';
import { icon } from '../icons.js';
import { registerDockPanel, apiCall, onStateEvents, LOADING_HTML, lockedHtml, msgHtml } from './dock_panel.js';

/** @param {import('../overlay_manager.js').OverlayManager} overlays */
export function registerWorkshopPanel(overlays) {
  registerDockPanel(overlays, 'workshop', { title: 'Workshop', mount: (body) => mountWorkshopPanel(body) });
}

function thumbHtml(item) {
  const render = renderUrl(state.items?.catalog?.[item.iid]?.model);
  if (render) return `<span class="ws-thumb ws-thumb--render" style="background-image:url('${render}')"></span>`;
  if (item.kind === 'structure') {
    return item.sprite ? `<span class="ws-thumb" style="background-image:url('/${escAttr(item.sprite)}')"></span>` : '<span class="ws-thumb"></span>';
  }
  return `<span class="ws-thumb"><canvas class="critter-sprite-canvas" data-iid="${escAttr(item.iid)}"
    data-sprite="${item.sprite ? `/${escAttr(item.sprite)}` : ''}" data-animation="${escAttr(item.animation || '')}"></canvas></span>`;
}

function tileHtml(i) {
  return `
    <button type="button" class="ws-card" data-iid="${escAttr(i.iid)}"
        aria-label="${escAttr(i.name || i.iid)}${i.upgrade_level ? `, ${i.upgrade_level} upgrades` : ''}">
      ${thumbHtml(i)}
      <span class="ws-card__name">${escHtml(i.name || i.iid)}</span>
      ${i.upgrade_level ? `<span class="ws-card__lvl">⬆${i.upgrade_level}</span>` : ''}
    </button>`;
}

/** Overview: Towers | Critters columns, one era separator per row across both. */
function overviewHtml(data) {
  const rows = groupByEra(data);
  if (!rows.length) return '<p class="muted">Nothing unlocked yet.</p>';
  const cell = (items) => `<div class="ws-cell">${items.map(tileHtml).join('')}</div>`;
  return `
    <div class="ws-cols">
      <h3 class="ws-colhead">Towers <span class="muted">${data.structures.length}</span></h3>
      <h3 class="ws-colhead">Critters <span class="muted">${data.critters.length}</span></h3>
      ${rows.map((r) => {
        const era = eraOf(r.eraIndex);
        return `
      <div class="ws-era" role="separator" aria-label="${escAttr(era.label)}"><span class="era-badge">${era.roman}</span> ${escHtml(era.label)}</div>
      ${cell(r.structures)}${cell(r.critters)}`;
      }).join('')}
    </div>`;
}

function mountWorkshopPanel(body) {
  let busy = false;
  let error = '';
  let selectedIid = null; // null = overview
  let overviewScroll = 0;
  let rendered = null; // 'overview' | 'detail': what the body shows right now

  // The rows live in state.workshop (prefetched at boot, refreshed in the
  // background): the panel draws at once from them instead of a loading state.
  const load = () => rest.getWorkshop().catch((err) => {
    error = err.message;
    render();
  });

  const find = (iid) => [...(state.workshop?.structures ?? []), ...(state.workshop?.critters ?? [])].find((i) => i.iid === iid);

  const render = () => {
    const data = state.workshop;
    if (!data) {
      body.innerHTML = error ? msgHtml(error) : LOADING_HTML;
      return;
    }
    if (!data.unlocked) {
      body.innerHTML = lockedHtml('The Workshop unlocks as your empire progresses. Advance through eras and complete research to unlock upgrades.');
      return;
    }
    const item = selectedIid ? find(selectedIid) : null;
    if (selectedIid && !item) selectedIid = null; // vanished (e.g. season reset)

    if (!item) {
      // A background refresh redraws the overview in place: keep where the user scrolled to
      const top = rendered === 'overview' ? body.scrollTop : overviewScroll;
      body.innerHTML = `${overviewHtml(data)}${msgHtml(error)}`;
      drawSpriteThumbs(body);
      body.querySelectorAll('.ws-card').forEach((btn) => btn.addEventListener('click', () => {
        overviewScroll = body.scrollTop;
        selectedIid = btn.dataset.iid;
        error = '';
        render();
        body.scrollTop = 0;
        body.querySelector('[data-action="back"]')?.focus();
      }));
      body.scrollTop = top;
      rendered = 'overview';
      return;
    }

    body.innerHTML = `
      <button type="button" class="ws-back" data-action="back" aria-label="Back to the workshop overview">
        ${icon('back', { size: 18 })}<span>Workshop</span>
      </button>
      ${detailHtml(item, busy)}
      ${msgHtml(error)}`;
    rendered = 'detail';
    drawSpriteThumbs(body);
    body.querySelector('[data-action="back"]').addEventListener('click', () => {
      selectedIid = null;
      error = '';
      render();
      [...body.querySelectorAll('.ws-card')].find((b) => b.dataset.iid === item.iid)?.focus({ preventScroll: true });
    });
    body.querySelectorAll('[data-upgrade]').forEach((btn) => btn.addEventListener('click', async () => {
      busy = true;
      error = '';
      render();
      try {
        await apiCall(rest.buyItemUpgrade(item.iid, btn.dataset.upgrade));
        rest.getSummary().catch(() => {}); // HUD gold
        await rest.getWorkshop();
      } catch (err) {
        error = err.message;
      }
      busy = false;
      render();
    }));
  };

  // Gold decides which buttons are affordable: refresh the rows when it changes
  let lastGold = state.summary?.resources?.gold;
  const offSummary = onStateEvents(['state:summary'], (s) => {
    const gold = s?.resources?.gold;
    if (gold === lastGold || busy) return;
    lastGold = gold;
    load();
  });
  const offWorkshop = onStateEvents(['state:workshop'], render);
  render();
  load(); // background refresh; redraws only if something changed
  return () => {
    offSummary();
    offWorkshop();
  };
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
