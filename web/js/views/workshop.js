/**
 * Workshop — per-stat upgrade shop for researched towers and critters.
 *
 * All rows, values and prices come from GET /api/empire/workshop (server
 * computed, same formulas as the battle); this view only displays them.
 * The 3D app shows the same data in ui/overlays/workshop_panel.js.
 */

import { rest } from '../rest.js';
import { pageTitle } from '../lib/page_title.js';
import { state } from '../state.js';
import { eventBus } from '../events.js';
import { escHtml, escAttr } from '../lib/html.js';
import { eraOf } from '../lib/eras.js';
import { drawSpriteThumbs } from '../lib/sprite_thumbs.js';
import { fmtWorkshopValue } from '../lib/format.js';

// ── Module state ──────────────────────────────────────────────
let _container = null;
let _selectedIid = null;
let _tab = 'structures'; // 'structures' | 'critters'
let _data = null; // GET /api/empire/workshop
let _unsubSummary = null;
let _gridScroll = { structures: 0, critters: 0 };
let _selectedByTab = { structures: null, critters: null };

const _items = () => _data?.[_tab] ?? [];

/** Re-fetch the workshop rows (gold changed, an upgrade was bought, …). */
async function _reload() {
  _data = await rest.getWorkshop();
  _render();
}

// ── Render helpers ────────────────────────────────────────────

function _thumbHtml(item, size) {
  if (item.kind === 'structure') {
    return item.sprite
      ? `<img src="/${escAttr(item.sprite)}" alt="" style="width:${size}px;height:${size}px;object-fit:contain;" onerror="this.style.display='none'">`
      : `<div style="width:${size}px;height:${size}px;background:rgba(255,255,255,0.06);border-radius:4px;"></div>`;
  }
  return `<canvas class="ws-critter-canvas" width="${size}" height="${size}" data-iid="${escAttr(item.iid)}"
    data-sprite="${item.sprite ? `/${escAttr(item.sprite)}` : ''}" data-animation="${escAttr(item.animation || '')}"></canvas>`;
}

function _statRows(item) {
  const price = `💰${item.price.toFixed(2)}`;
  return item.stats.map((s) => {
    const btnColor = item.can_afford ? '#c9a84c' : 'var(--danger, #e53935)';
    const btn = s.maxed
      ? '<span style="font-size:11px;color:var(--text-dim,#888);padding:2px 8px;">maxed</span>'
      : item.price > 0
        ? `<button class="ws-upgrade-btn" data-stat="${s.stat}" data-iid="${escAttr(item.iid)}" data-label="${price}"
             style="background:transparent;color:${btnColor};border:1px solid ${btnColor};
                    border-radius:var(--radius,4px);padding:2px 10px;font-size:12px;
                    cursor:${item.can_afford ? 'pointer' : 'not-allowed'};
                    opacity:${item.can_afford ? '1' : '0.6'};white-space:nowrap;"
             ${item.can_afford ? '' : 'disabled'}>${price}</button>`
        : '';
    return `
      <div class="ws-stat-row" data-stat="${s.stat}" data-iid="${escAttr(item.iid)}"
           style="display:flex;align-items:center;gap:8px;padding:6px 0;
                  border-bottom:1px solid rgba(255,255,255,0.05);">
        <div style="flex:1;font-size:13px;color:var(--text-dim,#888);">${escHtml(s.label)}</div>
        <div style="font-size:13px;min-width:60px;text-align:right;">
          ${s.value != null ? `${fmtWorkshopValue(s.value)} <span style="font-size:11px;color:var(--text-dim,#888);">${s.unit}</span>` : '—'}
        </div>
        ${s.next_value != null ? `<div style="font-size:11px;color:#7ec8a4;white-space:nowrap;">→ ${fmtWorkshopValue(s.next_value)} ${s.unit}</div>` : '<div></div>'}
        ${s.level > 0 ? `<div style="font-size:10px;background:rgba(201,168,76,0.2);color:#c9a84c;padding:1px 6px;border-radius:8px;white-space:nowrap;">Lv ${s.level}</div>` : '<div style="width:32px;"></div>'}
        <div>${btn}</div>
      </div>`;
  }).join('');
}

function _detailHtml(item) {
  if (!item) return '<div style="padding:32px;color:var(--text-dim,#888);">Item not found.</div>';
  const n = item.upgrade_level;
  return `
    <div style="padding:20px 24px;">
      <div style="display:flex;align-items:flex-start;gap:20px;margin-bottom:20px;">
        <div style="border-radius:8px;background:rgba(255,255,255,0.04);padding:4px;">${_thumbHtml(item, 72)}</div>
        <div>
          <div style="font-size:18px;font-weight:bold;margin-bottom:4px;">${escHtml(item.name || item.iid)}</div>
          <div style="font-size:12px;color:var(--text-dim,#888);margin-bottom:6px;">${eraOf(item.era_index).label}</div>
          ${n > 0
            ? `<div style="font-size:12px;background:rgba(201,168,76,0.15);color:#c9a84c;padding:2px 8px;border-radius:12px;display:inline-block;">⬆ ${n} upgrade${n !== 1 ? 's' : ''}</div>`
            : '<div style="font-size:12px;color:var(--text-dim,#888);">No upgrades yet</div>'}
        </div>
      </div>
      <div style="display:flex;flex-direction:column;">${_statRows(item)}</div>
    </div>`;
}

function _itemGridHtml(items) {
  if (items.length === 0) {
    return `<div style="padding:24px 16px;color:var(--text-dim,#888);font-size:13px;">Nothing unlocked yet.</div>`;
  }
  return `<div style="display:flex;flex-wrap:nowrap;gap:8px;padding:10px;">${items.map((item) => {
    const isSelected = item.iid === _selectedIid;
    return `
      <div class="ws-item-row" data-iid="${escAttr(item.iid)}" style="
        position:relative;cursor:pointer;border-radius:8px;padding:8px;width:80px;
        background:${isSelected ? 'rgba(201,168,76,0.15)' : 'rgba(255,255,255,0.04)'};
        border:1px solid ${isSelected ? 'rgba(201,168,76,0.5)' : 'rgba(255,255,255,0.08)'};
        transition:background 0.1s;text-align:center;flex-shrink:0;">
        <div style="display:flex;justify-content:center;margin-bottom:5px;">${_thumbHtml(item, 48)}</div>
        <div style="font-size:10px;line-height:1.2;overflow:hidden;display:-webkit-box;
             -webkit-line-clamp:2;-webkit-box-orient:vertical;color:${isSelected ? '#c9a84c' : 'inherit'};">
          ${escHtml(item.name || item.iid)}
        </div>
        ${item.upgrade_level > 0
          ? `<div style="position:absolute;top:3px;right:4px;font-size:9px;
              background:rgba(201,168,76,0.25);color:#c9a84c;padding:0 4px;border-radius:8px;">⬆${item.upgrade_level}</div>`
          : ''}
      </div>`;
  }).join('')}</div>`;
}

function _render() {
  if (!_container || !_data) return;
  const items = _items();

  // Ensure the selected IID is valid for the current tab
  if (_selectedIid && !items.some((i) => i.iid === _selectedIid)) _selectedIid = null;
  if (!_selectedIid && items.length > 0) _selectedIid = items[0].iid;

  const tabBtn = (id, label) => {
    const active = _tab === id;
    return `
    <button class="ws-tab" data-tab="${id}"
      style="padding:6px 16px;font-size:13px;cursor:pointer;
             background:${active ? 'rgba(201,168,76,0.15)' : 'transparent'};
             color:${active ? '#c9a84c' : 'var(--text-dim,#888)'};
             border:1px solid ${active ? 'rgba(201,168,76,0.4)' : 'rgba(255,255,255,0.1)'};
             border-radius:var(--radius,4px);transition:all 0.15s;">
      ${label} (${_data[id].length})
    </button>`;
  };

  _container.innerHTML = `
    <div style="padding:8px 16px 4px;display:flex;gap:8px;flex-shrink:0;border-bottom:1px solid rgba(255,255,255,0.08);">
      ${tabBtn('structures', '🛡 Towers')}
      ${tabBtn('critters', '⚔ Critters')}
    </div>
    <div style="display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;width:0;min-width:100%;">
      <!-- Item grid (top, horizontal scroll) -->
      <div class="ws-grid-scroller" style="flex-shrink:0;overflow-x:auto;overflow-y:hidden;
                  border-bottom:1px solid rgba(255,255,255,0.08);">
        ${_itemGridHtml(items)}
      </div>
      <!-- Detail panel (below, fills remaining space, never wider than viewport) -->
      <div id="ws-detail" style="flex:1;overflow-y:auto;overflow-x:hidden;">
        ${_selectedIid
          ? _detailHtml(items.find((i) => i.iid === _selectedIid))
          : '<div style="padding:32px;color:var(--text-dim,#888);font-size:13px;">Select an item above.</div>'}
      </div>
    </div>`;

  const scroller = _container.querySelector('.ws-grid-scroller');
  if (scroller) scroller.scrollLeft = _gridScroll[_tab] ?? 0;
  _bindEvents();
  requestAnimationFrame(() => drawSpriteThumbs(_container, '.ws-critter-canvas'));
}

function _bindEvents() {
  const keepScroll = () => {
    const scroller = _container.querySelector('.ws-grid-scroller');
    if (scroller) _gridScroll[_tab] = scroller.scrollLeft;
  };
  _container.querySelectorAll('.ws-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      keepScroll();
      _selectedByTab[_tab] = _selectedIid;
      _tab = btn.dataset.tab;
      _selectedIid = _selectedByTab[_tab];
      _render();
    });
  });
  _container.querySelectorAll('.ws-item-row').forEach((row) => {
    row.addEventListener('click', () => {
      keepScroll();
      _selectedIid = row.dataset.iid;
      _selectedByTab[_tab] = _selectedIid;
      _render();
    });
  });
  _container.querySelectorAll('.ws-upgrade-btn').forEach((btn) => {
    btn.addEventListener('click', _onUpgradeClick);
  });
}

function _showBtnError(btn, msg) {
  let errEl = btn.parentElement.querySelector('.ws-btn-error');
  if (!errEl) {
    errEl = document.createElement('div');
    errEl.className = 'ws-btn-error';
    errEl.style.cssText = 'color:#ef5350;font-size:11px;margin-top:4px;';
    btn.parentElement.appendChild(errEl);
  }
  errEl.textContent = msg;
  setTimeout(() => errEl.remove(), 3000);
}

async function _onUpgradeClick(e) {
  const btn = e.currentTarget;
  const { iid, stat } = btn.dataset;
  if (!iid || !stat) return;
  btn.disabled = true;
  btn.textContent = '…';
  try {
    const resp = await rest.buyItemUpgrade(iid, stat);
    if (!resp.success) throw new Error(resp.error ?? 'Error');
    // Optimistic gold for the HUD; the summary refresh overwrites it
    if (state.summary?.resources && resp.gold != null) state.summary.resources.gold = resp.gold;
    if (state.summary) state.summary.item_upgrades = resp.item_upgrades ?? state.summary.item_upgrades;
    await _reload();
  } catch (err) {
    btn.disabled = false;
    btn.textContent = btn.dataset.label ?? 'Upgrade';
    _showBtnError(btn, err.message || 'Error');
  }
}

// ── View lifecycle ────────────────────────────────────────────

function init(el) {
  _container = el;
}

async function enter() {
  pageTitle.set('⚙ Workshop');
  if (!((state.summary?.effects?.enable_workshop ?? 0) > 0)) {
    _container.innerHTML = `<div class="empty-state"><div class="empty-icon">🔒</div>
      <p>The Workshop unlocks as your empire progresses.<br>
      Advance through eras and complete research to unlock upgrades.</p></div>`;
    return;
  }
  // Gold decides which buttons are affordable: refresh the rows when it changes
  let lastGold = state.summary?.resources?.gold;
  _unsubSummary = eventBus.on('state:summary', (s) => {
    const gold = s?.resources?.gold;
    if (gold !== lastGold) {
      lastGold = gold;
      _reload().catch(() => {});
    }
  });
  try {
    await _reload();
  } catch (err) {
    if (err.message.includes('Unauthorized')) return;
    throw err;
  }
}

function leave() {
  _unsubSummary?.();
  _unsubSummary = null;
  _selectedIid = null;
}

export default { id: 'workshop', title: 'Workshop', init, enter, leave };
