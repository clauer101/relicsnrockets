/**
 * Small tile overlays: buying a void tile (F13), castle/spawnpoint info and
 * enemy territory (F24).
 */

import { fmtRes } from '../../../lib/format.js';
import { escHtml } from '../../../lib/html.js';
import { rest } from '../../../rest.js';
import { state as store } from '../../../state.js';

/** Empire names by uid, loaded once on the first enemy-tile click. */
let _empireNames = null;
function empireName(uid) {
  _empireNames ??= rest.getEmpires()
    .then((resp) => new Map((resp?.empires || []).map((e) => [e.uid, e.name])))
    .catch(() => new Map());
  return _empireNames.then((names) => names.get(uid) || `Empire #${uid}`);
}

const BASE_INFO = {
  castle: { title: 'Castle', text: 'Critters that reach the castle cost you life.' },
  spawnpoint: { title: 'Spawnpoint', text: 'Attacking critters enter your map here.' },
};

/**
 * @param {import('../overlay_manager.js').OverlayManager} overlays
 * @param {import('../../controllers/editor.js').EditorController} editor
 */
export function registerTileActionOverlays(overlays, editor) {
  overlays.register('buy-tile', {
    title: 'Unowned tile',
    mount(body, { q, r }, ctl) {
      const price = store.summary?.tile_price ?? 0;
      const affordable = editor.canAfford(price);
      body.innerHTML = `
        <dl class="kv"><dt>Hex</dt><dd>${q}, ${r}</dd>
          <dt>Cost</dt><dd class="${affordable ? '' : 'text-danger'}">💰 ${fmtRes(price)}</dd></dl>
        ${editor.locked ? '' : `<button type="button" class="btn btn--primary btn--block" data-action="buy"
          ${affordable ? '' : 'disabled title="Not enough gold"'}>Buy tile</button>`}
        <p class="overlay-msg" role="status"></p>`;
      const btn = body.querySelector('[data-action="buy"]');
      const msg = body.querySelector('.overlay-msg');
      btn?.addEventListener('click', async () => {
        btn.disabled = true;
        msg.textContent = '';
        try {
          const resp = await editor.buyTile(q, r);
          if (resp.success) {
            ctl.close();
            return;
          }
          msg.textContent = `✗ ${resp.error || 'Failed to buy tile'}`;
        } catch (err) {
          msg.textContent = `✗ ${err.message}`;
        }
        msg.classList.add('text-danger');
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
