/**
 * Tower details (F7, F10): server-computed stats, target mode (single tower or
 * all towers of the type) and
 * selling with the server-computed refund.
 */

import { escHtml, escAttr } from '../../../lib/html.js';
import { ERA_ROMAN, ERA_LABEL_EN } from '../../../lib/eras.js';
import { fmtStat, fmtTowerEffects, fmtRes, fmtBuffed } from '../../../lib/format.js';
import { state as store } from '../../../state.js';
import { renderUrl } from '../../../lib/render_image.js';
import { isPhone } from '../collapsible.js';

const SELECT_LABELS = { first: '▶ First', last: '◀ Last', random: '⁇ Random' };

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {import('../../controllers/editor.js').EditorController} editor
 */
export function registerTowerOverlay(overlays, editor) {
  overlays.register('tower', {
    title: 'Tower',
    mount(body, { q, r }, ctl) {
      const tile = editor.state.getTile(q, r);
      const t = editor.tower(tile.type);
      const cat = editor.catalogItem(tile.type) || {};
      const info = t || cat;
      const eff = t?.effective || info;
      ctl.setTitle(info.name || tile.type);
      const level = eff.upgrade_level || 0;
      const current = tile.select || info.select || 'first';
      // Server values of a tower standing in the boost area of a building
      const boost = store.summary?.boosts?.towers?.[`${q},${r}`];
      const stats = boost || eff;
      const mark = (html, buffed = !!boost) => (buffed ? fmtBuffed(html) : html);
      const effects = Object.entries(stats.effects || {})
        .map(([k, v]) => mark(escHtml(fmtTowerEffects({ [k]: v })), !!boost && (k === 'burn_dps' || k === 'slow_ratio')))
        .join(', ');

      body.innerHTML = `
        <div class="tower-head">
          <span class="tower-head__thumb" style="background-image:url('${escAttr(renderUrl(info.model || cat.model) || `/${info.sprite || ''}`)}')"></span>
          <div>
            <div><span class="era-badge">${ERA_ROMAN[info.era] || ''}</span> ${escHtml(ERA_LABEL_EN[info.era] || info.era || '')}</div>
            ${level ? `<div class="upgrade-badge">⬆ Lv ${level}</div>` : ''}
          </div>
        </div>
        <dl class="kv kv--tiles">
          <dt>Damage</dt><dd>${mark(fmtStat(stats.damage))}</dd>
          <dt>Range</dt><dd>🎯 ${fmtStat(eff.range)} hex</dd>
          <dt>Reload</dt><dd>${mark(`${fmtStat(stats.reload_time_ms / 1000)} s`)}</dd>
          ${effects ? `<dt>Effects</dt><dd>${effects}</dd>` : ''}
          ${boost ? `<dt>Boost</dt><dd>${fmtBuffed(`+${Math.round(boost.value * 100)}%`)}</dd>` : ''}
        </dl>
        <div class="menu-section menu-section--row">Target${editor.locked ? '' : `
          <label class="check"><input type="checkbox" data-apply-all /> Apply to all ${escHtml(info.name || '')}</label>`}
        </div>
        ${editor.locked ? `<p>${SELECT_LABELS[current]}</p>` : `
        <div class="segmented" role="group" aria-label="Target mode">
          ${Object.entries(SELECT_LABELS).map(([v, label]) =>
            `<button type="button" class="segmented__btn${v === current ? ' is-active' : ''}" data-select="${v}">${label}</button>`).join('')}
        </div>
        <button type="button" class="btn btn--danger btn--block" data-action="sell">
          🗑 Empty tile${t?.sell_refund ? ` (💰 ${fmtRes(t.sell_refund)} refund)` : ''}
        </button>`}`;

      body.querySelectorAll('[data-select]').forEach((btn) => btn.addEventListener('click', () => {
        editor.setSelect(q, r, btn.dataset.select, body.querySelector('[data-apply-all]').checked);
        // On phones the sheet covers the map: picking a target mode is the whole task
        if (isPhone()) ctl.close();
        else body.querySelectorAll('[data-select]').forEach((b) => b.classList.toggle('is-active', b === btn));
      }));
      body.querySelector('[data-action="sell"]')?.addEventListener('click', () => {
        editor.clear(q, r);
        ctl.close();
      });
    },
  });
}
