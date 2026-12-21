/**
 * Build menu for an empty tile (F7): the Towers tab with the tower cards
 * (and the spawnpoint if the map has none), and the switch to the Buildings panel. Same dock container as the
 * other build panels. Unaffordable cards are disabled.
 */

import { escHtml, escAttr } from '../../../lib/html.js';
import { ERA_ROMAN } from '../../../lib/eras.js';
import { fmtStat, fmtTowerEffects, fmtRes } from '../../../lib/format.js';
import { state } from '../../../state.js';
import { renderUrl } from '../../../lib/render_image.js';
import { DOCK_PANEL_CLASS } from './dock_panel.js';
import { buildSwitchHtml, wireBuildSwitch } from './build_switch.js';

/** Render of the 3D portal model. */
const SPAWNPOINT_IMAGE = '/assets/3d_high/bases/portal.webp';

/** Spawnpoint card, only while the map has none (moving it happens on its tile). */
const SPAWNPOINT_CARD = `
  <button type="button" class="build-card build-card--base" data-type="spawnpoint" title="Critters enter here">
    <span class="build-card__thumb" style="background-image:url('${SPAWNPOINT_IMAGE}')"></span>
    <span class="build-card__name">Spawnpoint</span>
  </button>`;

/** Tower iids the empire can build, newest era first (classic order). */
function buildableTowers() {
  return Object.keys(state.items?.structures || {}).reverse();
}

/**
 * Tower cards of the empire (server values). Shared by the tile menu and the
 * Buildings panel; bind the clicks with bindTowerCards and the links with bindOpenLinks.
 */
export function towerCardsHtml() {
  const towers = buildableTowers();
  if (!towers.length) {
    return '<p class="muted">No towers available — research <a href="#" data-open="research">Hunting</a> first.</p>';
  }
  return `<div class="card-grid">${towers.map((iid) => towerCard(iid)).join('')}</div>`;
}

/** Call `onPick(type)` for every enabled card (tower or waypoint) inside `root`. */
export function bindTowerCards(root, onPick) {
  root.querySelectorAll('.build-card:not([disabled])').forEach((card) => {
    card.addEventListener('click', () => onPick(card.dataset.type));
  });
}

/** Links with `data-open="<overlay>"` open that overlay (e.g. the research panel). */
export function bindOpenLinks(root, overlays) {
  root.querySelectorAll('[data-open]').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      overlays.open(link.dataset.open);
    });
  });
}

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {import('../../controllers/editor.js').EditorController} editor
 */
export function registerPlaceOverlay(overlays, editor) {
  overlays.register('place', {
    title: 'Build',
    className: DOCK_PANEL_CLASS,
    mount(body, { q, r }) {
      const needsSpawn = !editor.inBattle && ![...editor.state.tiles.values()].some((t) => t.type === 'spawnpoint');
      body.innerHTML = `
        ${buildSwitchHtml('towers')}
        ${needsSpawn ? `
        <div class="menu-section">Waypoints</div>
        <div class="card-row">${SPAWNPOINT_CARD}</div>` : ''}
        <div class="menu-section">Towers</div>
        ${towerCardsHtml()}`;

      wireBuildSwitch(body, (id) => {
        if (id === 'buildings') overlays.open('buildings');
      });
      bindTowerCards(body, (type) => editor.place(q, r, type));
      bindOpenLinks(body, overlays);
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
      <span class="build-card__thumb" style="background-image:url('${escAttr(renderUrl(t.model) || `/${t.sprite || ''}`)}')"></span>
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
