/**
 * Small tile overlays: the buy popup over a void tile (F13), castle/spawnpoint info and
 * enemy territory (F24).
 */

import { groundHeight } from '../../scene/ground.js';
import { hexKey } from '../../../lib/hex.js';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { fmtRes } from '../../../lib/format.js';
import { escHtml } from '../../../lib/html.js';
import { state as store } from '../../../state.js';
import { loadEmpireNames } from '../../state/empire_names.js';
import { hexToWorld } from '../../scene/terrain.js';
import { TILE_TOP } from '../../scene/model_rules.js';
import { placementButtonHtml } from '../placement_button.js';

/** Height of the buy popup above its tile. */
const LABEL_HEIGHT = 1;

/** Name of an empire for the enemy-territory overlay. */
function empireName(uid) {
  return loadEmpireNames([uid]).then((names) => names.get(uid) || `Empire #${uid}`);
}

const BASE_INFO = {
  castle: { title: 'Castle', text: 'Critters that reach the castle cost you life.' },
  spawnpoint: { title: 'Spawnpoint', text: 'Attacking critters enter your map here.' },
};

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {import('../../controllers/editor.js').EditorController} editor
 * @param {import('../../scene/world_scene.js').WorldScene} world
 */
export function registerTileActionOverlays(overlays, editor, world) {
  overlays.register('buy-tile', {
    placement: 'tile',
    attach(el, { q, r }) {
      const label = new CSS2DObject(el);
      const { x, z } = hexToWorld(q, r);
      label.position.set(x, TILE_TOP + groundHeight(x, z) + LABEL_HEIGHT, z);
      world.scene.add(label);
      world.requestRender();
      // Taps on the HUD dismiss the popup too; map taps are handled by the editor
      const onOutside = (e) => {
        if (!el.contains(e.target) && e.target !== world.renderer.domElement) overlays.close('buy-tile');
      };
      document.addEventListener('pointerdown', onOutside, true);
      return () => {
        document.removeEventListener('pointerdown', onOutside, true);
        world.scene.remove(label);
        world.requestRender();
      };
    },
    mount(body, { q, r }, ctl) {
      const terrain = editor.state.terrain.get(hexKey(q, r))?.type;
      const clears = terrain === 'forest' || terrain === 'field';
      const price = (clears ? store.summary?.[`${terrain}_tile_price`] : store.summary?.tile_price) ?? 0;
      const slope = editor.state.slopes.has(hexKey(q, r));
      const action = clears ? `Clear ${terrain}` : slope ? 'Buy slope' : 'Buy tile';
      body.innerHTML = placementButtonHtml('buy', `${action} · 💰 ${fmtRes(price)}`);
      if (slope) body.insertAdjacentHTML('beforeend', '<div class="placement-pill">Slope: path only, nothing can be built here</div>');
      const btn = body.querySelector('[data-action="buy"]');
      const showError = (text) => {
        body.querySelector('.placement-pill')?.remove();
        body.insertAdjacentHTML('beforeend', `<div class="placement-pill" role="status">${escHtml(text)}</div>`);
      };
      btn.addEventListener('click', async () => {
        // Stays enabled when unaffordable so it looks like the "Place here" button
        if (!editor.canAfford(price)) {
          showError('Not enough gold');
          return;
        }
        btn.disabled = true;
        body.querySelector('.placement-pill')?.remove();
        let error;
        try {
          const resp = await editor.buyTile(q, r);
          if (resp.success) {
            ctl.close();
            return;
          }
          error = resp.error || 'Failed to buy tile';
        } catch (err) {
          error = err.message;
        }
        showError(error);
        btn.disabled = false;
      });
    },
  });

  overlays.register('base', {
    title: 'Base',
    mount(body, { q, r }, ctl) {
      const type = editor.state.getTile(q, r)?.type;
      const info = BASE_INFO[type];
      ctl.setTitle(info?.title || type);
      const canClear = !editor.locked && !editor.inBattle;
      body.innerHTML = `
        <p class="muted">${info?.text || ''}</p>
        <dl class="kv"><dt>Hex</dt><dd>${q}, ${r}</dd></dl>
        ${canClear ? '<button type="button" class="btn btn--danger btn--block" data-action="clear">🗑 Empty tile</button>' : ''}`;
      body.querySelector('[data-action="clear"]')?.addEventListener('click', () => {
        editor.clear(q, r);
        ctl.close();
      });
    },
  });

  overlays.register('enemy', {
    title: 'Enemy Territory',
    mount(body, { q, r }) {
      const enemy = editor.state.enemyAt(q, r);
      if (!enemy) return;
      // iid is the tower iid, or the tile type for castle/spawnpoint/empty/path tiles
      const structure = BASE_INFO[enemy.iid]?.title || (enemy.iid && editor.catalogItem(enemy.iid)?.name) || null;
      body.innerHTML = `
        <dl class="kv"><dt>Owner</dt><dd class="text-danger" data-field="owner">⚔ …</dd>
          ${structure ? `<dt>Structure</dt><dd>${escHtml(structure)}</dd>` : ''}
          <dt>Hex</dt><dd>${q}, ${r}</dd></dl>`;
      empireName(enemy.uid).then((name) => {
        const dd = body.querySelector('[data-field="owner"]');
        if (dd) dd.textContent = `⚔ ${name}`;
      });
    },
  });
}
