/**
 * Build menu for an empty tile (F7): castle/spawnpoint and tower cards with
 * cost and server-computed stats. Unaffordable cards are disabled.
 */

import { escHtml, escAttr } from '../../../lib/html.js';
import { ERA_ROMAN } from '../../../lib/eras.js';
import { fmtStat, fmtTowerEffects, fmtRes } from '../../../lib/format.js';

const BASES = [
  { type: 'castle', name: 'Castle', icon: '🏰', hint: 'Critters must reach it' },
  { type: 'spawnpoint', name: 'Spawnpoint', icon: '🌀', hint: 'Critters enter here' },
];

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {import('../../controllers/editor.js').EditorController} editor
 * @param {{classicUrl:(hash:string) => string}} opts
 */
export function registerPlaceOverlay(overlays, editor, { classicUrl }) {
  overlays.register('place', {
    title: 'Build',
    mount(body, { q, r }) {
      const tiles = editor.state.tiles;
      const has = (type) => [...tiles.values()].some((t) => t.type === type);
      const towers = editor.buildableTowers();

      body.innerHTML = `
        ${editor.inBattle ? '' : `
        <div class="menu-section">Waypoints</div>
        <div class="card-row">
          ${BASES.map((b) => `
            <button type="button" class="build-card build-card--base" data-type="${b.type}" title="${escAttr(b.hint)}">
              <span class="build-card__icon">${b.icon}</span>
              <span class="build-card__name">${b.name}${has(b.type) ? ' <small>(move)</small>' : ''}</span>
            </button>`).join('')}
        </div>`}
        <div class="menu-section">Towers</div>
        ${towers.length ? `<div class="card-grid">${towers.map((iid) => towerCard(editor, iid)).join('')}</div>`
          : `<p class="muted">No towers available — research <a href="${escAttr(classicUrl('#research'))}">Hunting</a> first.</p>`}`;

      body.querySelectorAll('.build-card:not([disabled])').forEach((card) => {
        card.addEventListener('click', () => editor.place(q, r, card.dataset.type));
      });
    },
  });
}

function towerCard(editor, iid) {
  const t = editor.tower(iid);
  const eff = t.effective || t;
  const cost = t.costs?.gold || 0;
  const affordable = editor.canAfford(cost);
  const effects = fmtTowerEffects(eff.effects);
  return `
    <button type="button" class="build-card" data-type="${escAttr(iid)}" ${affordable ? '' : 'disabled'}
      title="${escAttr(t.name)}${affordable ? '' : ' — not enough gold'}">
      <span class="build-card__thumb" style="background-image:url('/${escAttr(t.sprite || '')}')"></span>
      <span class="build-card__name">${escHtml(t.name)} <span class="era-badge">${ERA_ROMAN[t.era] || ''}</span></span>
      ${cost ? `<span class="build-card__cost${affordable ? '' : ' build-card__cost--short'}">💰 ${fmtRes(cost)}</span>` : ''}
      <span class="build-card__stats">
        <span title="Damage">⚔️ ${fmtStat(eff.damage)}</span>
        <span title="Range">🎯 ${fmtStat(eff.range)}</span>
        <span title="Reload">⏱️ ${fmtStat(eff.reload_time_ms / 1000, 1)}s</span>
      </span>
      ${effects ? `<span class="build-card__effects">${escHtml(effects)}</span>` : ''}
    </button>`;
}
