/**
 * Building placement on the world map.
 *
 * "Build" in the Buildings panel spawns the building as a ghost on the map.
 * The ghost is dragged (mouse, touch) or tapped onto a tile and always snaps to
 * the tile grid. Its footprint is green on a valid spot — then a "Place here"
 * button floats above it — and red otherwise. Whether a spot is valid is the
 * server's call (GET /api/empire/building/spots); this controller only shows it.
 * On tiles that can be bought but are not owned yet the button buys them and builds,
 * showing the total cost (`purchases` of the spots response).
 * "Place here" starts the build (POST /api/empire/build with the anchor tile);
 * an already placed building is moved the same way (Move, free of charge). Moving onto
 * a building or tower of the same footprint swaps the two (also decided by the server).
 *
 * Walls (catalog `placement: 'border'`) have no tile: the outline of the empire shows
 * the wall model and "Place here" builds it. They cannot be moved.
 *
 * Moving what already stands on the map: Ctrl (Cmd) + drag with the mouse, or a long
 * press with touch or pen, picks it up (a hint above the clicked tile says so).
 * Releasing on a valid spot moves it at once; on an invalid spot it stays floating
 * and can be dragged on. A tower gets a one-tile ghost with server spots
 * (GET /api/empire/tower/spots, POST /api/empire/tower/move); the spawnpoint and a
 * plain castle tile use the same two endpoints.
 */

import { groundHeight, seatHeight } from '../scene/ground.js';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { rest } from '../../rest.js';
import { state as store } from '../../state.js';
import { escHtml } from '../../lib/html.js';
import { fmtRes } from '../../lib/format.js';
import { apiCall } from '../ui/overlays/dock_panel.js';
import { hexToWorld } from '../scene/terrain.js';
import { hexKey, parseKey } from '../../lib/hex.js';
import { TILE_TOP } from '../scene/model_rules.js';
import { createBuildingPlaceholder, disposeBuildingPlaceholder } from '../scene/placeholders.js';
import { harborSite } from '../rules/harbor_rules.js';
import { showBuildingModel } from '../scene/building_models.js';
import { TargetArrows } from '../scene/target_arrows.js';
import { FootprintOverlay } from '../scene/footprint_overlay.js';
import { isWall } from '../rules/wall_rules.js';
import { PlacementBar } from '../ui/placement_bar.js';
import { placementButtonHtml } from '../ui/placement_button.js';
import { placementBridge } from '../state/placement_bridge.js';
import {
  parseSpots, spotCheck, footprintCells, grabOffset, anchorFromGrab, cellsCenter, reasonText, usableCells, placedBuildings,
  nearestValid, purchaseLabel,
} from '../rules/placement_rules.js';
import { BASE_TYPES, isCastleTile, isTowerType } from '../rules/map_rules.js';
import { buildTarget } from '../state/build_target.js';

const GHOST_OPACITY = 0.9;
const GHOST_OPACITY_DRAG = 0.75;
/** Height the ghost hovers while it is dragged (world units). */
const LIFT = 0.15;
const LABEL_HEIGHT = 1.15;
/** Height of a building's slab: a successor is drawn above it (world units). */
const ON_PREDECESSOR_LIFT = 0.12;
/** Panning starts this close to the canvas edge while dragging (px), at this many camera distances per second. */
const EDGE_PX = 56;
const EDGE_SPEED = 0.8;
/** A new ghost closer to the canvas edge than this share of its size is brought into view. */
const VIEW_MARGIN = 0.15;
const ERROR_MS = 4000;
/** Touch: holding this long without moving picks a building up. */
const LONG_PRESS_MS = 450;
/** Pointer travel that ends a long press, and that arms edge panning while dragging (px). */
const SLOP_PX = 10;

/** Towers are placed on the tile map, buildings through the building API. */
function isTowerIid(iid) {
  return !!store.items?.structures?.[iid];
}

export class PlacementController {
  /**
   * @param {object} deps
   * @param {import('../scene/world_scene.js').WorldScene} deps.world
   * @param {import('../state/map_state.js').MapState} deps.state
   * @param {import('../scene/picking.js').Picker} deps.picker
   * @param {import('../scene/buildings.js').BuildingsLayer} deps.buildings
   * @param {import('../scene/structures.js').StructuresLayer} deps.structures
   * @param {import('../ui/map_banner.js').MapBanner} deps.banner
   * @param {{locked:boolean}} deps.editor  map edits are locked while spectating
   * @param {(summary:object) => void} deps.onSummary  HUD refresh
   */
  constructor({ world, state, models, picker, buildings, structures, walls, banner, editor, onSummary }) {
    this.world = world;
    this.state = state;
    this.models = models;
    this.picker = picker;
    this.buildings = buildings;
    this.structures = structures;
    this.walls = walls;
    this.banner = banner;
    this.editor = editor;
    this.onSummary = onSummary;
    this.overlay = new FootprintOverlay(world);
    this.arrows = new TargetArrows(world);
    this.bar = new PlacementBar(document.getElementById('overlay-root'), { onCancel: () => this.cancel() });
    /** @type {null|{iid:string, moving:boolean, spots:object, anchor:{q:number,r:number}, ghost:THREE.Group,
     *   label:CSS2DObject, dragging:boolean, grab:object|null, pointer:{x:number,y:number}|null,
     *   quick:boolean, busy:boolean, error:string, hint:string}} */
    this._session = null;
    /** Quick move that has not created its session yet (long press running, spots loading). */
    this._press = null;
    this._lastPointerType = 'mouse';
    this._canvas = world.renderer.domElement;

    this._onDown = (e) => this._pointerDown(e);
    this._onMove = (e) => this._pointerMove(e);
    this._onUp = (e) => this._pointerUp(e);
    this._onPressMove = (e) => this._pressMove(e);
    this._onPressUp = (e) => this._pressUp(e);
    this._onKey = (e) => { if (e.key === 'Escape') this.cancel(); };
    this._onContext = (e) => this._contextMenu(e);
    // Capture phase on the stage: runs before MapControls sees the press
    world.container.addEventListener('pointerdown', this._onDown, true);
    world.container.addEventListener('contextmenu', this._onContext);
    placementBridge.bind((iid, opts) => this.start(iid, opts));
  }

  get active() {
    return !!this._session;
  }

  /** Iid being placed, or null (read by tests). */
  get iid() {
    return this._session?.iid ?? null;
  }

  /** Anchor tile of the ghost, or null (read by tests). */
  get anchor() {
    return this._session ? { ...this._session.anchor } : null;
  }

  /**
   * Start placing a new building or tower picked in the Buildings menu, or move a placed one.
   * A tile tapped before the pick is the target: a single-tile item is placed on it at once,
   * a larger footprint starts as a ghost on it. Without a target the ghost starts on a free
   * valid spot and offers "Place here" there (see _startHex).
   * @param {string} iid
   * @param {{moving?:boolean}} [opts]
   */
  async start(iid, { moving = false } = {}) {
    if (this.editor.locked) return;
    this.cancel();
    const target = moving ? null : buildTarget.take();
    if (isWall(store.items?.catalog?.[iid])) {
      this._startWall(iid);
      return;
    }
    const tower = isTowerIid(iid);
    let resp;
    try {
      resp = await apiCall(tower && !moving ? rest.newTowerSpots(iid) : rest.buildingSpots(iid));
    } catch (err) {
      this._flashError(err.message);
      return;
    }
    if (this._session) return; // another start() won the race while the request ran
    const spots = parseSpots(resp);
    if (target && spots.footprint.length === 1) {
      const check = spotCheck(spots, target);
      if (!check.valid) this._flashError(reasonText(check.reason, this._names(spots.buildsOn)));
      else await this._placeAt(iid, target);
      return;
    }
    const anchor = (moving && spots.current) || target || this._startHex(spots);
    this._begin({ iid, moving, spots, anchor, tower: null });
    this._reveal(anchor);
  }

  /**
   * Where a ghost without a target starts: on its predecessor, else on the free valid spot
   * closest to the middle of the view, else in the middle of the view.
   */
  _startHex(spots) {
    const center = this._viewCenterHex() || { q: 0, r: 0 };
    const below = this._predecessorHex(spots);
    if (below && spotCheck(spots, below).valid) return below;
    return nearestValid(spots, center) || below || center;
  }

  /** Move the camera to a tile that is outside the view or close to its edge. */
  _reveal({ q, r }) {
    const p = this.picker.projectHex(q, r);
    const { clientWidth: w, clientHeight: h } = this._canvas;
    const inside = p && p.x > w * VIEW_MARGIN && p.x < w * (1 - VIEW_MARGIN)
      && p.y > h * VIEW_MARGIN && p.y < h * (1 - VIEW_MARGIN);
    if (!inside) this.world.lookAt(hexToWorld(q, r));
  }

  /**
   * A building that must be built on a placed predecessor starts its ghost on that
   * predecessor (on its anchor tile when the server accepts it there), not in the view center.
   * @returns {{q:number,r:number}|null}
   */
  _predecessorHex(spots) {
    if (!spots.onTopOf.length) return null;
    const placed = placedBuildings(this.state.tiles);
    const hexes = spots.onTopOf.filter((i) => placed.has(i)).map((i) => placed.get(i).anchor);
    return hexes.find((h) => spotCheck(spots, h).valid) || hexes[0] || null;
  }

  /** Single tile, tapped beforehand: place it on that tile without a ghost. */
  async _placeAt(iid, anchor) {
    try {
      if (isTowerIid(iid)) {
        if (!this.editor.place(anchor.q, anchor.r, iid)) throw new Error(`Cannot place ${this._names([iid])[0]} here`);
      } else {
        await this._buildAt(iid, anchor);
      }
    } catch (err) {
      this._flashError(err.message);
    }
  }

  /** Start a new building on `anchor`; the server validates the spot and charges it (and the missing tiles). */
  async _buildAt(iid, anchor, { buyTiles = false } = {}) {
    await apiCall(rest.buildItem(iid, anchor.q, anchor.r, { buyTiles }));
    // Summary first: the building must appear as "under construction" right away
    this.onSummary(await rest.getSummary());
    this.state.setFromServer(await rest.loadMap());
  }

  /** The floating confirm/cancel label that follows the placement. */
  _addLabel() {
    const labelEl = document.createElement('div');
    labelEl.className = 'placement-label';
    labelEl.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="confirm"]')) this._confirm();
    });
    const label = new CSS2DObject(labelEl);
    this.world.scene.add(label);
    return label;
  }

  /**
   * Create the ghost and the session for a building or tower.
   * @param {{iid:string, moving:boolean, spots:object, anchor:{q:number,r:number}, tower:{q:number,r:number}|null}} args
   *   tower: the tower's own tile when a tower is moved (null for buildings)
   */
  _begin({ iid, moving, spots, anchor, tower }) {
    const ghost = createBuildingPlaceholder(spots.footprint, { opacity: GHOST_OPACITY });
    this.world.scene.add(ghost);
    const label = this._addLabel();

    this._session = {
      iid, moving, tower, spots, anchor, ghost, label, dragging: false, grab: null, pointer: null, quick: false,
      busy: false, error: '', hint: '',
    };
    this._showGhostModel();
    if (tower) this.structures.setHidden(hexKey(tower.q, tower.r));
    else if (moving) this.buildings.setHidden(iid);
    document.addEventListener('keydown', this._onKey);
    placementBridge.setActive({ iid, moving });
    this.overlay.showAvailable(usableCells(spots));
    this._render();
  }

  /** Load the ghost's model. A harbor turns its docks to the water around its tiles: it is put together again per tile. */
  _showGhostModel() {
    const s = this._session;
    const entry = store.items?.catalog?.[s.iid];
    const links = entry?.waterside ? harborSite(footprintCells(s.anchor, s.spots.footprint), this.state.terrain) : null;
    const water = links ? links.map((l) => `${l.open}|${l.moles}`).join(';') : '';
    if (s.water === water) return;
    if (s.water !== undefined) {
      this.world.scene.remove(s.ghost);
      disposeBuildingPlaceholder(s.ghost);
      s.ghost = createBuildingPlaceholder(s.spots.footprint, { opacity: GHOST_OPACITY });
      this.world.scene.add(s.ghost);
    }
    s.water = water;
    showBuildingModel(this.models, s.ghost, entry?.model, s.spots.footprint, { links })
      .then((shown) => shown && this.world.requestRender());
  }

  /** Walls: the outline shows the wall, nothing to drag. */
  _startWall(iid) {
    const label = this._addLabel();
    this._session = { iid, wall: true, moving: false, label, dragging: false, busy: false, error: '' };
    document.addEventListener('keydown', this._onKey);
    placementBridge.setActive({ iid, moving: false });
    this.walls.setPreview(iid);
    this._renderWall();
  }

  /** Abort without charging anything. */
  cancel() {
    this._endPress();
    if (this._session) this._finish();
  }

  /** A tap or click on a map tile while placing: move the ghost there. */
  onTileClick(hex) {
    const s = this._session;
    if (!s || s.busy || s.wall) return;
    if (grabOffset(s.anchor, s.spots.footprint, hex)) return; // on the ghost itself
    this._moveTo(hex);
  }

  // ── Dragging ──────────────────────────────────────────────

  _local(e) {
    const rect = this._canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  _viewCenterHex() {
    return this.picker.hexAt(this._canvas.clientWidth / 2, this._canvas.clientHeight / 2);
  }

  _pointerDown(e) {
    this._lastPointerType = e.pointerType;
    if (!e.isPrimary) {
      if (this._press && !this._press.armed) this._endPress(); // second finger → pinch
      return;
    }
    if (e.target !== this._canvas || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const s = this._session;
    if (!s) {
      this._startPress(e);
      return;
    }
    if (s.wall || s.busy) return;
    const p = this._local(e);
    const hex = this.picker.hexAt(p.x, p.y);
    const grab = hex && grabOffset(s.anchor, s.spots.footprint, hex);
    if (!grab) return; // not on the ghost: the map pans, a tap moves the ghost
    e.stopPropagation();
    e.preventDefault();
    this._startDrag(e.pointerId, grab, p);
    this._render();
  }

  _startDrag(pointerId, grab, pointer) {
    const s = this._session;
    Object.assign(s, { dragging: true, grab, pointer, pointerId, from: pointer, travelled: false });
    this.world.controls.enabled = false;
    try {
      this._canvas.setPointerCapture?.(pointerId);
    } catch {
      // the pointer is already gone: the window listeners are enough
    }
    window.addEventListener('pointermove', this._onMove);
    window.addEventListener('pointerup', this._onUp);
    window.addEventListener('pointercancel', this._onUp);
    this._offEdgePan = this.world.addTicker((dt) => this._edgePan(dt));
  }

  _pointerMove(e) {
    const s = this._session;
    if (!s?.dragging || e.pointerId !== s.pointerId) return;
    s.pointer = this._local(e);
    s.travelled ||= Math.hypot(s.pointer.x - s.from.x, s.pointer.y - s.from.y) > SLOP_PX;
    this._followPointer();
  }

  _pointerUp(e) {
    const s = this._session;
    if (!s || e.pointerId !== s.pointerId) return;
    this._endDrag();
    if (s.quick && e.type === 'pointerup') this._drop();
    else this._render();
  }

  /** Release of a quick move: back on its own tile ends it, a valid spot moves it, otherwise it keeps floating. */
  _drop() {
    const s = this._session;
    const from = s.spots.current;
    if (s.anchor.q === from.q && s.anchor.r === from.r) {
      this._finish();
      return;
    }
    this._render();
    this._confirm(); // does nothing on an invalid spot
  }

  _endDrag() {
    const s = this._session;
    window.removeEventListener('pointermove', this._onMove);
    window.removeEventListener('pointerup', this._onUp);
    window.removeEventListener('pointercancel', this._onUp);
    this._offEdgePan?.();
    this._offEdgePan = null;
    this.world.controls.enabled = true;
    if (s) {
      s.dragging = false;
      s.grab = null;
    }
  }

  // ── Quick move ────────────────────────────────────────────

  /**
   * What a quick move would pick up under the pointer, or null.
   * @returns {{hex:{q:number,r:number}, tile:object}|null}
   */
  _movableAt({ x, y }) {
    if (this.editor.locked) return null;
    const hex = this.picker.hexAt(x, y);
    const tile = hex && !this.state.enemyAt(hex.q, hex.r) && this.state.getTile(hex.q, hex.r);
    if (!tile) return null;
    const isBase = BASE_TYPES.includes(tile.type) || isCastleTile(tile);
    if (isBase && this.editor.inBattle) return null;
    return isBase || tile.type === 'building' || isTowerType(tile.type) ? { hex, tile } : null;
  }

  /** Press on the map outside of a placement: Ctrl+drag picks up at once, touch after a long press. */
  _startPress(e) {
    this._endPress();
    const mouse = e.pointerType === 'mouse';
    // Controls are off while something else owns the camera (ruler mode)
    if ((mouse && !e.ctrlKey && !e.metaKey) || !this.world.controls.enabled) return;
    const p = this._local(e);
    const target = this._movableAt(p);
    if (!target) return;
    this._press = { ...target, pointerId: e.pointerId, from: p, pointer: p, armed: false, released: false, timer: null };
    window.addEventListener('pointermove', this._onPressMove);
    window.addEventListener('pointerup', this._onPressUp);
    window.addEventListener('pointercancel', this._onPressUp);
    if (mouse) {
      e.stopPropagation(); // neither a map pan nor a tile click
      e.preventDefault();
      this._pickUp();
    } else {
      this._press.timer = setTimeout(() => this._pickUp(), LONG_PRESS_MS);
    }
  }

  _pressMove(e) {
    const press = this._press;
    if (!press || e.pointerId !== press.pointerId) return;
    press.pointer = this._local(e);
    if (!press.armed && Math.hypot(press.pointer.x - press.from.x, press.pointer.y - press.from.y) > SLOP_PX) {
      this._endPress(); // the map is being panned
    }
  }

  _pressUp(e) {
    const press = this._press;
    if (!press || e.pointerId !== press.pointerId) return;
    if (!press.armed || e.type === 'pointercancel') this._endPress();
    else press.released = true; // released while the spots are still loading
  }

  _endPress() {
    const press = this._press;
    if (!press) return;
    this._press = null;
    clearTimeout(press.timer);
    window.removeEventListener('pointermove', this._onPressMove);
    window.removeEventListener('pointerup', this._onPressUp);
    window.removeEventListener('pointercancel', this._onPressUp);
    if (press.armed) this.world.controls.enabled = true;
  }

  /** The press became a move: load the spots and put the ghost under the pointer. */
  async _pickUp() {
    const press = this._press;
    const { hex, tile } = press;
    press.armed = true;
    this.world.controls.enabled = false;
    this.editor.dismissTileUi();
    navigator.vibrate?.(15);
    const tower = isTowerType(tile.type);
    const base = BASE_TYPES.includes(tile.type);
    const iid = tile.type === 'building' ? tile.iid : tile.type;
    let spots;
    try {
      spots = parseSpots(await apiCall(tower || base ? rest.towerSpots(hex.q, hex.r) : rest.buildingSpots(iid)));
    } catch (err) {
      if (this._press !== press) return;
      this._endPress();
      this._flashError(err.message);
      return;
    }
    if (this._press !== press) return; // cancelled meanwhile
    this._endPress();
    if (this._session) return;
    const anchor = spots.current;
    this._begin({ iid, moving: true, spots, anchor, tower: tower || base ? anchor : null });
    const s = this._session;
    s.quick = true;
    const grab = grabOffset(anchor, spots.footprint, hex) || { dq: 0, dr: 0 };
    this._startDrag(press.pointerId, grab, press.pointer);
    this._followPointer();
    this._render();
    if (press.released) {
      this._endDrag();
      this._drop();
    }
  }

  /** Right click cancels. A long press or Ctrl+click also raises this event and must not. */
  _contextMenu(e) {
    const gesture = this._lastPointerType !== 'mouse' || e.ctrlKey || e.metaKey;
    if (!this._session && !this._press) return;
    e.preventDefault();
    if (!gesture) this.cancel();
  }

  /** Snap the ghost to the tile under the pointer. */
  _followPointer() {
    const s = this._session;
    const hex = this.picker.hexAt(s.pointer.x, s.pointer.y);
    if (hex) this._moveTo(anchorFromGrab(hex, s.grab));
  }

  /** Pan the camera while the pointer rests near the canvas edge, so far tiles can be reached. */
  _edgePan(dt) {
    const s = this._session;
    if (!s?.pointer || !s.travelled) return; // picked up near the edge: wait for a drag
    const { clientWidth: w, clientHeight: h } = this._canvas;
    const push = (v, max) => (v < EDGE_PX ? -(EDGE_PX - v) / EDGE_PX : v > max - EDGE_PX ? (v - (max - EDGE_PX)) / EDGE_PX : 0);
    const dx = push(s.pointer.x, w);
    const dz = push(s.pointer.y, h);
    if (!dx && !dz) return;
    const speed = this.world.camera.position.distanceTo(this.world.controls.target) * EDGE_SPEED * dt;
    this.world.panBy(dx * speed, dz * speed);
    this._followPointer();
  }

  _moveTo(anchor) {
    const s = this._session;
    if (anchor.q === s.anchor.q && anchor.r === s.anchor.r) return;
    s.anchor = anchor;
    s.error = '';
    s.hint = '';
    this._showGhostModel();
    this._render();
  }

  // ── Confirm ───────────────────────────────────────────────

  async _confirm() {
    const s = this._session;
    if (!s || s.busy || s.dragging) return;
    const check = s.wall ? null : spotCheck(s.spots, s.anchor);
    if (check && !check.valid) return;
    const purchase = check?.purchase;
    if (purchase && !this.editor.canAfford(purchase.total_cost)) {
      s.hint = 'Not enough gold';
      this._render();
      return;
    }
    s.busy = true;
    s.error = '';
    s.hint = '';
    this._render();
    const { iid, moving, anchor, tower } = s;
    try {
      if (s.wall) {
        await apiCall(rest.buildItem(iid));
        this.onSummary(await rest.getSummary());
      } else if (tower) {
        const resp = await apiCall(rest.moveTower(tower.q, tower.r, anchor.q, anchor.r));
        this.onSummary(await rest.getSummary()); // boosted values depend on the tile
        this.state.setFromServer({ tiles: resp.tiles, path: resp.path });
      } else if (moving) {
        const resp = await apiCall(rest.moveBuilding(iid, anchor.q, anchor.r));
        this.onSummary(await rest.getSummary()); // boost areas and boosted values moved along
        this.state.setFromServer({ tiles: resp.tiles, path: resp.path });
      } else if (isTowerIid(iid)) {
        if (purchase) {
          const bought = await this.editor.buyTile(anchor.q, anchor.r);
          if (!bought.success) throw new Error(bought.error || 'Failed to buy tile');
          s.spots.purchases.delete(hexKey(anchor.q, anchor.r)); // owned now, also if placing fails
          s.spots.valid.add(hexKey(anchor.q, anchor.r));
        }
        // A new tower is saved with the tile map (gold and path are checked there)
        if (!this.editor.place(anchor.q, anchor.r, iid)) throw new Error(`Cannot place ${this._names([iid])[0]} here`);
      } else {
        await this._buildAt(iid, anchor, { buyTiles: !!purchase });
      }
    } catch (err) {
      if (this._session === s) {
        s.busy = false;
        s.error = err.message;
        this._render();
      }
      return;
    }
    if (this._session === s) this._finish();
  }

  _finish() {
    const s = this._session;
    this._endDrag();
    this._session = null;
    document.removeEventListener('keydown', this._onKey);
    if (s.wall) {
      this.walls.setPreview(null);
    } else {
      this.world.scene.remove(s.ghost);
      disposeBuildingPlaceholder(s.ghost);
    }
    this.world.scene.remove(s.label);
    s.label.element.remove();
    if (!s.wall) {
      this.overlay.hide();
      this.arrows.hide();
    }
    this.bar.hide();
    this.buildings.setHidden(null);
    this.structures.setHidden(null);
    placementBridge.setActive(null);
    this.world.requestRender();
  }

  // ── View ──────────────────────────────────────────────────

  /** Redraw ghost, footprint, floating label and status bar for the current anchor. */
  _render() {
    const s = this._session;
    if (s.wall) {
      this._renderWall();
      return;
    }
    const check = spotCheck(s.spots, s.anchor);
    const cells = footprintCells(s.anchor, s.spots.footprint);
    const onPredecessor = (c) => this._onPredecessor(c);
    const ownFree = (c) => this._isUsable(c);
    // Cosmetic only: the blocked tiles of an invalid footprint are drawn stronger
    this.overlay.show(cells, check.valid, (c) => !ownFree(c));

    this._showArrows(s, check.valid);

    const seat = seatHeight(cells);
    const base = hexToWorld(s.anchor.q, s.anchor.r, TILE_TOP + seat);
    // Built over a predecessor: rest on top of its slab instead of z-fighting with it
    const raised = cells.some(onPredecessor) ? ON_PREDECESSOR_LIFT : 0;
    // A quick move that has no valid spot yet keeps floating after the release
    const lifted = s.dragging || (s.quick && !check.valid);
    const swap = this._swapName(s);
    s.ghost.position.set(base.x, base.y + (swap ? ON_PREDECESSOR_LIFT : 0) + raised + (lifted ? LIFT : 0), base.z);
    for (const m of s.ghost.userData.materials) {
      m.opacity = lifted ? GHOST_OPACITY_DRAG : GHOST_OPACITY;
    }

    const center = cellsCenter(cells);
    s.label.position.set(center.x, TILE_TOP + seat + LABEL_HEIGHT, center.z);
    s.label.element.innerHTML = s.dragging ? '' : this._labelHtml(s, check);
    s.label.visible = !s.dragging;

    const name = this._name(s.iid);
    const chain = s.spots.buildsOn.length > 0;
    const needs = chain && !s.spots.onTopOf.length && !s.spots.current; // nothing to build on yet
    const target = chain ? `onto ${this._names(s.spots.buildsOn).join(' or ')}` : 'onto a free tile in your territory';
    let status = `Drag ${target}`;
    if (needs) status = `Build and place ${this._names(s.spots.buildsOn).join(' or ')} first`;
    if (swap) status = `Swaps places with ${swap}`;
    else if (check.purchase) {
      const { tiles, tile_cost: tileCost, item_cost: itemCost } = check.purchase;
      status = `${tiles.length > 1 ? 'Tiles' : 'Tile'} 💰 ${fmtRes(tileCost)} + ${name} 💰 ${fmtRes(itemCost)}`;
    } else if (check.valid) status = 'Valid spot – confirm with Place here';
    else if (s.quick) status = `Not possible here – drag it ${target}`;
    if (s.dragging) status = 'Release to drop – snaps to the nearest tile';
    this.bar.show({
      title: `${s.spots.current ? 'MOVING' : 'PLACING'} · ${name.toUpperCase()}`,
      status,
      tone: check.valid ? 'valid' : 'invalid',
    });
    this.world.requestRender();
  }

  /** Walls: floating "Place here" over the empire and the status bar. */
  _renderWall() {
    const s = this._session;
    const owned = [...this.state.tiles].filter(([, t]) => t.type !== 'void').map(([key]) => parseKey(key));
    const center = cellsCenter(owned);
    s.label.position.set(center.x, TILE_TOP + groundHeight(center.x, center.z) + LABEL_HEIGHT, center.z);
    s.label.element.innerHTML = s.error ? `<div class="placement-pill">${escHtml(s.error)}</div>` : this._confirmHtml(s);
    const name = store.items?.catalog?.[s.iid]?.name || s.iid;
    this.bar.show({
      title: `PLACING · ${name.toUpperCase()}`,
      status: 'Walls stand on the border of your empire – confirm with Place here',
      tone: 'valid',
    });
    this.world.requestRender();
  }

  /** Golden arrows over the predecessors the building has to be built on (not once the ghost sits on one). */
  _showArrows(s, valid) {
    const placed = placedBuildings(this.state.tiles);
    const points = valid ? [] : s.spots.onTopOf.filter((i) => placed.has(i)).map((i) => {
      const { anchor, footprint } = placed.get(i);
      return cellsCenter(footprintCells(anchor, footprint));
    });
    this.arrows.show(points);
  }

  _onPredecessor(c) {
    const t = this.state.getTile(c.q, c.r);
    return t?.type === 'building' && this._session.spots.onTopOf.includes(t.iid);
  }

  /** Tile the building could occupy: empty, a predecessor's, or (when moving) its own. */
  _isUsable(c) {
    const s = this._session;
    const t = this.state.getTile(c.q, c.r);
    const own = s.tower
      ? c.q === s.tower.q && c.r === s.tower.r
      : s.moving && t?.type === 'building' && t.iid === s.iid;
    return t?.type === 'empty' || this._onPredecessor(c) || own;
  }

  _labelHtml(s, check) {
    if (s.error) return `<div class="placement-pill">${escHtml(s.error)}</div>`;
    if (!check.valid) return `<div class="placement-pill">${escHtml(reasonText(check.reason, this._names(s.spots.buildsOn)))}</div>`;
    return this._confirmHtml(s);
  }

  _confirmHtml(s) {
    const purchase = !s.wall && spotCheck(s.spots, s.anchor).purchase;
    let text = !s.wall && this._swapName(s) ? '⇄ Swap' : '✓ Place here';
    if (purchase) text = purchaseLabel(purchase, fmtRes(purchase.total_cost));
    const hint = s.hint ? `<div class="placement-pill" role="status">${escHtml(s.hint)}</div>` : '';
    return placementButtonHtml('confirm', s.busy ? 'Placing…' : text, { disabled: s.busy }) + hint;
  }

  /** Name of what changes places with the ghost on its anchor, or null. */
  _swapName(s) {
    const iid = s.spots.swaps.get(hexKey(s.anchor.q, s.anchor.r));
    return iid ? iid.split(',').map((i) => this._name(i)).join(' and ') : null;
  }

  _name(iid) {
    return store.items?.catalog?.[iid]?.name || iid.charAt(0).toUpperCase() + iid.slice(1).toLowerCase();
  }

  _names(iids) {
    return iids.map((i) => store.items?.catalog?.[i]?.name || i);
  }

  _flashError(text) {
    this.banner.show(`❌ ${text}`, { level: 'error' });
    setTimeout(() => this.banner.hide(), ERROR_MS);
  }

  destroy() {
    this.cancel();
    this.world.container.removeEventListener('pointerdown', this._onDown, true);
    this.world.container.removeEventListener('contextmenu', this._onContext);
    this.overlay.destroy();
    this.arrows.destroy();
  }
}
