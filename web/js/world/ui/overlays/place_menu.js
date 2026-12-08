/**
 * Build menu for an empty tile (F7): the Towers tab with the waypoints and the
 * tower cards, and the switch to the Buildings panel. Same dock container as the
 * other build panels. Unaffordable cards are disabled.
 */

import { escHtml, escAttr } from '../../../lib/html.js';
import { ERA_ROMAN } from '../../../lib/eras.js';
import { fmtStat, fmtTowerEffects, fmtRes } from '../../../lib/format.js';
import { state } from '../../../state.js';
import { DOCK_PANEL_CLASS } from './dock_panel.js';
import { buildSwitchHtml, wireBuildSwitch } from './build_switch.js';

const BASES = [
  { type: 'castle', name: 'Castle', icon: '🏰', hint: 'Critters must reach it' },
  { type: 'spawnpoint', name: 'Spawnpoint', icon: '🌀', hint: 'Critters enter here' },
];

/** Tower iids the empire can build, newest era first (classic order). */
function buildableTowers() {
  return Object.keys(state.items?.structures || {}).reverse();
}

/**
 * Tower cards of the empire (server values). Shared by the tile menu and the
 * Buildings panel; bind the clicks with bindTowerCards.
 * @param {((hash:string) => string)|null} classicUrl  classic page link builder, or null
 */
export function towerCardsHtml(classicUrl = null) {
  const towers = buildableTowers();
  if (!towers.length) {
    const hunting = classicUrl ? `<a href="${escAttr(classicUrl('#research'))}">Hunting</a>` : 'Hunting';
    return `<p class="muted">No towers available — research ${hunting} first.</p>`;
  }
  return `<div class="card-grid">${towers.map((iid) => towerCard(iid)).join('')}</div>`;
}

/** Call `onPick(type)` for every enabled card (tower or waypoint) inside `root`. */
export function bindTowerCards(root, onPick) {
  root.querySelectorAll('.build-card:not([disabled])').forEach((card) => {
    card.addEventListener('click', () => onPick(card.dataset.type));
  });
}

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {import('../../controllers/editor.js').EditorController} editor
 * @param {{classicUrl:(hash:string) => string}} opts
 */
export function registerPlaceOverlay(overlays, editor, { classicUrl }) {
  overlays.register('place', {
    title: 'Build',
    className: DOCK_PANEL_CLASS,
    mount(body, { q, r }) {
      const tiles = editor.state.tiles;
      const has = (type) => [...tiles.values()].some((t) => t.type === type);

      body.innerHTML = `
        ${buildSwitchHtml('towers')}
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
        ${towerCardsHtml(classicUrl)}`;

      wireBuildSwitch(body, (id) => {
        if (id === 'buildings') overlays.open('buildings');
      });
      bindTowerCards(body, (type) => editor.place(q, r, type));
    },
  });
}

function towerCard(iid) {
  const t = state.items?.structures?.[iid];
  const eff = t.effective || t;
  const cost = t.costs?.gold || 0;
  const affordable = !cost || (state.summary?.resources?.gold ?? 0) >= cost;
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
