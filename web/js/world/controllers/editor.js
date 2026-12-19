/**
 * Map editor (F7–F13): what a tile click opens, placing/selling towers and
 * bases, target mode, buying void tiles, and saving the map.
 *
 * Mirrors the classic editor (views/defense.js, views/defense/placement.js):
 * edits are applied locally, then auto-saved after 800 ms via PUT /api/map;
 * the server response (tiles + path) replaces the local map. An invalid map
 * (no path) shows a persistent banner with a Save button.
 */

import { rest } from '../../rest.js';
import { state as store } from '../../state.js';
import { hexKey, parseKey } from '../../lib/hex.js';
import { serializeTiles } from '../../lib/map_tiles.js';
import { BASE_TYPES, isCastleTile, isTowerType, missingBaseMessage, placementChanges, storedSelect } from '../rules/map_rules.js';
import { buildTarget } from '../state/build_target.js';

const AUTOSAVE_MS = 800;

export class EditorController {
  /**
   * @param {object} deps
   * @param {import('../state/map_state.js').MapState} deps.state
   * @param {import('../ui/overlay_manager.js').OverlayManager} deps.overlays
   * @param {import('../scene/range_ring.js').RangeRing} deps.range
   * @param {import('../ui/map_banner.js').MapBanner} deps.banner
   * @param {(summary:object) => void} deps.onSummary  HUD refresh
   */
  constructor({ state, overlays, range, banner, onSummary }) {
    this.state = state;
    this.overlays = overlays;
    this.range = range;
    this.banner = banner;
    this.onSummary = onSummary;
    this._saveTimer = null;
    this._saving = false;
    /** Map edits are locked while spectating another empire (P4). */
    this.locked = false;
    /** Bases cannot be moved during a battle (set by the battle controller). */
    this.inBattle = false;
    /** Called with ([{q, r}], value) after a target-mode change (live battle push). */
    this.onSelect = null;
    /** Called with the hex whose overlay is open, or null when it closes (selection highlight). */
    this.onTileSelected = null;
    this._selected = null;
    /** Floating hint above the clicked tile on how to move it (set by the app). */
    this.moveHint = null;
    /** Gold marking of a selected building's boost area (set by the app). */
    this.boostArea = null;
    // A panel that is not about a tile (dock) takes the hint away
    overlays.onChange?.((panel) => { if (panel && !this._selected) this.moveHint?.hide(); });
  }

  /**
   * Show how to move what stands on the tile. Bases stay put during a battle.
   */
  _hintMove({ q, r }, tile) {
    const isBase = BASE_TYPES.includes(tile.type) || isCastleTile(tile);
    if (this.locked || (isBase && this.inBattle)) return;
    this.moveHint?.show({ q, r });
  }

  /** Close whatever belongs to a selected tile, to make room for moving it. */
  dismissTileUi() {
    const panel = this.overlays.openPanel;
    if (panel) this.overlays.close(panel);
    this.moveHint?.hide();
    this.range.hide();
    this.boostArea?.hide();
  }

  /** Open a tile overlay and keep the tile highlighted while it is open. */
  _openTileOverlay(name, q, r) {
    const hex = { q, r };
    this._selected = hex;
    this.onTileSelected?.(hex);
    this.overlays.open(name, { q, r }).then(() => {
      if (this._selected !== hex) return; // another tile was selected meanwhile
      this._selected = null;
      this.onTileSelected?.(null);
      this.moveHint?.hide();
      this.boostArea?.hide();
    });
  }

  /** Mark the tiles the building boosts (nothing for buildings without a boost). */
  _showBoostArea(iid) {
    const cells = store.summary?.boosts?.sources?.[iid]?.cells || [];
    // All tiles of the building, not only the clicked one (also before its panel opens on mobile)
    const own = [...this.state.tiles].filter(([, t]) => t.type === 'building' && t.iid === iid)
      .map(([key]) => parseKey(key));
    this.boostArea?.show(cells.map(([q, r]) => ({ q, r })), own);
  }

  // ── Data access (server values only) ──────────────────────

  /** Tower entry for the empire (incl. server-computed `effective`, `sell_refund`). */
  tower(iid) {
    return store.items?.structures?.[iid] || null;
  }

  /** Any item from the full catalog (name, sprite, model, era). */
  catalogItem(iid) {
    return store.items?.catalog?.[iid] || null;
  }

  /** Towers the empire can build, newest era first (classic order). */
  buildableTowers() {
    return Object.keys(store.items?.structures || {}).reverse();
  }

  gold() {
    return store.summary?.resources?.gold ?? 0;
  }

  canAfford(cost) {
    return !cost || this.gold() >= cost;
  }

  /** Effective range of a tower type in hex units (server-computed). */
  rangeOf(iid) {
    return this.tower(iid)?.effective?.range ?? this.catalogItem(iid)?.range ?? 0;
  }

  // ── Tile clicks ───────────────────────────────────────────

  /** Entry point for a click on a map tile. */
  onTileClick({ q, r }) {
    // A tap beside the buy popup only dismisses it; it does not open the next one
    const dismissedBuy = this.overlays.isOpen('buy-tile');
    this.overlays.close('buy-tile');
    this.moveHint?.hide();
    this.boostArea?.hide();
    // The tapped empty tile is the target of the next Buildings-menu pick; any other tap clears it
    const empty = !this.state.enemyAt(q, r) && this.state.getTile(q, r)?.type === 'empty';
    buildTarget.set(empty ? { q, r } : null);
    // Enemy tiles win over the client-only void ring (classic behavior).
    if (this.state.enemyAt(q, r)) {
      this.range.hide();
      this._openTileOverlay('enemy', q, r);
      return;
    }
    const tile = this.state.getTile(q, r);
    if (!tile) return;

    // The hint comes after opening: replacing the previous overlay hides it
    if (isTowerType(tile.type)) {
      this.range.show(q, r, this.rangeOf(tile.type));
      this._openTileOverlay('tower', q, r);
      this._hintMove({ q, r }, tile);
      return;
    }

    this.range.hide();
    if (tile.type === 'void') {
      if (!this.locked && !dismissedBuy) this._openTileOverlay('buy-tile', q, r);
    } else if (tile.type === 'empty') {
      if (!this.locked) this._openTileOverlay('place', q, r);
    } else if (tile.type === 'building') {
      this._showBoostArea(tile.iid);
      this._openTileOverlay('building', q, r);
      this._hintMove({ q, r }, tile);
    } else if (BASE_TYPES.includes(tile.type)) {
      this._openTileOverlay('base', q, r);
      this._hintMove({ q, r }, tile);
    }
  }

  // ── Edits ─────────────────────────────────────────────────

  /** Place a tower or base on an empty tile (optimistic gold update). */
  place(q, r, type) {
    if (this.locked) return false;
    const changes = placementChanges(this.state.tiles, hexKey(q, r), type);
    if (!changes) return false;
    const cost = this.tower(type)?.costs?.gold || 0;
    if (!this.canAfford(cost)) return false;
    buildTarget.set(null);
    this.state.applyChanges(changes);
    if (cost && store.summary?.resources) {
      // Optimistic; the next summary from the server overwrites it.
      store.summary.resources.gold = Math.max(0, this.gold() - cost);
      this.onSummary(store.summary);
    }
    this.overlays.close('place');
    this._checkAndSave();
    return true;
  }

  /** Move the castle or spawnpoint standing on `from` to the empty tile `to`. */
  moveBase(from, to) {
    const type = this.state.getTile(from.q, from.r)?.type;
    return BASE_TYPES.includes(type) && this.place(to.q, to.r, type);
  }

  /** Empty a tile (sell a tower, remove a base). */
  clear(q, r) {
    if (this.locked) return;
    this.state.applyChanges([[hexKey(q, r), { type: 'empty' }]]);
    this.range.hide();
    this._checkAndSave();
  }

  /**
   * Set the target mode of a tower, or of all towers of its type.
   * @param {'first'|'last'|'random'} value
   */
  setSelect(q, r, value, applyAll = false) {
    if (this.locked) return;
    const type = this.state.getTile(q, r)?.type;
    if (!isTowerType(type)) return;
    const keys = applyAll
      ? [...this.state.tiles].filter(([, t]) => t.type === type).map(([k]) => k)
      : [hexKey(q, r)];
    this.state.applyChanges(keys.map((k) => [k, { type, select: storedSelect(value) }]));
    this.onSelect?.(keys.map((k) => parseKey(k)), value);
    this._scheduleSave();
  }

  /** Buy a void tile; reloads map and summary on success. */
  async buyTile(q, r) {
    if (this.locked) return { success: false, error: 'Map is locked' };
    const resp = await rest.buyTile(q, r);
    if (resp.success) {
      this.onSummary(await rest.getSummary());
      this.state.setFromServer(await rest.loadMap());
    }
    return resp;
  }

  // ── Saving ────────────────────────────────────────────────

  _checkAndSave() {
    const missing = missingBaseMessage(this.state.tiles);
    if (missing) {
      clearTimeout(this._saveTimer);
      this.state.setPath(null);
      this.banner.show(missing);
      return;
    }
    this._scheduleSave();
  }

  _scheduleSave() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.save(), AUTOSAVE_MS);
  }

  /** True while an auto-save is pending or running (tests wait on this). */
  get busy() {
    return this._saveTimer !== null || this._saving;
  }

  /** Save now: PUT /api/map, then adopt the server's tiles and path. */
  async save() {
    clearTimeout(this._saveTimer);
    this._saveTimer = null;
    if (this.locked) return;
    this._saving = true;
    this.banner.setSaving(true);
    try {
      const resp = await rest.saveMap(serializeTiles(this.state.tiles));
      if (resp?.success === false) {
        this.state.setPath(null);
        this.banner.show(`⚠️ ${resp.error || 'No valid path'}`, { onSave: () => this.save() });
        return;
      }
      if (resp?.tiles) this.state.setFromServer({ tiles: resp.tiles, path: resp.path });
      else this.state.setPath(resp?.path);
      this.banner.hide();
      this.onSummary(await rest.getSummary());
    } catch (err) {
      console.error('[editor] save failed:', err);
      this.banner.show(`❌ ${err.message || 'Save failed'}`, { onSave: () => this.save(), level: 'error' });
    } finally {
      this._saving = false;
      this.banner.setSaving(false);
    }
  }

  /** Tower tiles of a type (for "apply to all" counts). */
  countOfType(type) {
    let n = 0;
    for (const t of this.state.tiles.values()) if (t.type === type) n++;
    return n;
  }
}
