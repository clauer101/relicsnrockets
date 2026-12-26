/**
 * Placed buildings on the map.
 *
 * Source: the `building` tiles of the map state (every footprint tile carries
 * the building's iid, the anchor tile is flagged). Until the 3D models exist
 * each building is a procedural placeholder (scene/placeholders.js); a building
 * whose catalog entry has a `model` shows that GLB as soon as it is loaded.
 * Buildings under construction (remaining effort > 0) are drawn half
 * transparent; the one being built carries a progress bar (a pause symbol while the queue works elsewhere).
 *
 * Unlike towers there is at most one copy per iid, so there is no batching:
 * every building owns its materials and fades on its own.
 */

import { seatHeight } from './ground.js';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { state as store } from '../../state.js';
import { eventBus } from '../../events.js';
import { isGameFrozen } from '../../lib/game_state.js';
import { QUEUES, queueProgress, effortPct } from '../../lib/queue_progress.js';
import { fmtSecs } from '../../lib/format.js';
import { icon } from '../ui/icons.js';
import { applyLabelScale } from './label_scale.js';
import { placedBuildings, footprintCells, cellsCenter } from '../rules/placement_rules.js';
import { harborSite } from '../rules/harbor_rules.js';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';
import { showBuildingModel } from './building_models.js';
import { gateEdges } from './base_assembly.js';
import { createBuildingPlaceholder, disposeBuildingPlaceholder, setBuildingOpacity } from './placeholders.js';

/** Opacity of a building under construction. */
export const CONSTRUCTION_OPACITY = 0.45;
const LABEL_HEIGHT = 1.05;

export class BuildingsLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} state
   * @param {import('./models.js').ModelCache} models  loads the GLB of a building (placeholder until then)
   * @param {{foreign?: boolean, ambient?: boolean}} [opts]  ambient: animate flames, smoke and flags; foreign: another empire's map (replay, spectate) — no build progress from our summary
   */
  constructor(world, state, models, { foreign = false, ambient = true } = {}) {
    this.world = world;
    this.state = state;
    this.models = models;
    this._foreign = foreign;
    /** @type {Map<string, {signature:string, object:THREE.Group, label:CSS2DObject, underConstruction:boolean}>} */
    this._items = new Map();
    /** Building hidden while the player moves it. */
    this._hidden = null;
    /** @type {{iid:string, remainSecs:number, at:number}|null} countdown of the building being built */
    this._active = null;

    /** @type {Set<THREE.AnimationMixer>} flames, smoke and flags of the modular era bases */
    this._mixers = new Set();
    this._stopTicker = null;
    this.ambientEnabled = ambient;

    state.on('tiles', () => this.sync());
    state.on('path', () => this._onPath());
    eventBus.on('state:summary', () => this.sync());
    eventBus.on('state:items', () => this.sync());
    this._timer = setInterval(() => this._tick(), 1000);
    this._onZoom = () => this._scaleLabels();
    world.controls.addEventListener('change', this._onZoom);
    this.sync();
  }

  /** Labels shrink when zoomed out and grow when zoomed in, like the map under them. */
  _scaleLabels() {
    for (const { label } of this._items.values()) applyLabelScale(label.element, this.world);
  }

  /** Hide one building (while it is being moved) or show all again (null). */
  setHidden(iid) {
    this._hidden = iid;
    this.sync();
  }

  /** Iids of the drawn buildings (read by tests). */
  get iids() {
    return [...this._items.keys()];
  }

  /** Whether the drawn building is translucent (read by tests). */
  isUnderConstruction(iid) {
    return this._items.get(iid)?.underConstruction ?? null;
  }

  /** Our own summary drives the build progress; a foreign map has none. */
  get _summary() {
    return this._foreign ? null : store.summary;
  }

  sync() {
    const wanted = placedBuildings(this.state.tiles);
    if (this._hidden) wanted.delete(this._hidden);
    const summary = this._summary;
    for (const iid of [...this._items.keys()]) {
      if (!wanted.has(iid)) this._remove(iid);
    }
    for (const [iid, { anchor, footprint }] of wanted) {
      const underConstruction = (summary?.buildings?.[iid] ?? 0) > 0;
      const signature = `${anchor.q},${anchor.r}|${footprint.map((o) => `${o.dq},${o.dr}`).join(';')}`;
      const item = this._items.get(iid);
      if (item && item.signature !== signature) {
        this._remove(iid);
      }
      if (!this._items.has(iid)) this._add(iid, anchor, footprint, signature, underConstruction);
      else this._setConstruction(iid, underConstruction);
    }
    this._updateActive();
    this.world.requestRender();
  }

  _add(iid, anchor, footprint, signature, underConstruction) {
    const object = createBuildingPlaceholder(footprint, { opacity: underConstruction ? CONSTRUCTION_OPACITY : 1 });
    const entry = store.items?.catalog?.[iid];
    const links = entry?.waterside ? harborSite(footprintCells(anchor, footprint), this.state.terrain) : null;
    // Level on the highest ground under any of its hexes (see plinths.js); a harbor stands in the water of its basin
    const seat = links ? 0 : seatHeight(footprintCells(anchor, footprint));
    object.position.copy(hexToWorld(anchor.q, anchor.r, TILE_TOP + seat));
    this.world.scene.add(object);
    showBuildingModel(this.models, object, entry?.model, footprint, { anchor, path: this.state.path, links })
      .then((shown) => {
        if (!shown) return;
        if (this._reassembleIfGateMoved(iid)) return; // built without the path that arrived meanwhile
        const mixer = object.userData.mixer;
        if (mixer) this._addMixer(mixer);
        this.world.requestRender();
      });

    const labelEl = document.createElement('div');
    labelEl.className = 'building-label';
    labelEl.innerHTML = '<div class="building-label__box">'
      + '<span class="building-label__text"></span>'
      + '<div class="building-label__row">'
      + `<span class="building-label__pause">${icon('pause', { size: 14 })}</span>`
      + '<span class="bar bar--buildings"><span class="bar__fill"></span></span></div></div>';
    const label = new CSS2DObject(labelEl);
    const center = cellsCenter(footprintCells(anchor, footprint));
    label.position.set(center.x, TILE_TOP + seat + LABEL_HEIGHT, center.z);
    label.visible = false;
    this.world.scene.add(label);

    this._items.set(iid, {
      signature, object, label, underConstruction, anchor, footprint, gates: this._gateKey(anchor, footprint),
      pause: labelEl.querySelector('.building-label__pause'),
      text: labelEl.querySelector('.building-label__text'),
      fill: labelEl.querySelector('.bar__fill'),
    });
    this._setConstruction(iid, underConstruction, true);
    this._scaleLabels();
  }

  _setConstruction(iid, underConstruction, force = false) {
    const item = this._items.get(iid);
    if (!force && item.underConstruction === underConstruction) return;
    item.underConstruction = underConstruction;
    setBuildingOpacity(item.object, underConstruction ? CONSTRUCTION_OPACITY : 1);
    item.label.visible = underConstruction;
    item.label.element.style.display = underConstruction ? '' : 'none';
    if (underConstruction) this._showPaused(iid, item);
  }

  /** Paused: pause symbol next to the frozen progress of the stored effort. */
  _showPaused(iid, item) {
    const summary = this._summary;
    const items = store.items;
    const q = QUEUES.buildings;
    const { pct } = queueProgress(summary, items?.buildings?.[iid], iid, q.storedKey, q.speedFn);
    item.pause.hidden = false;
    item.text.textContent = 'paused';
    item.fill.style.width = `${pct}%`;
  }

  /** Gate edges of a modular base for the current path (a changed key re-assembles the base). */
  _gateKey(anchor, footprint) {
    return gateEdges(footprint, anchor, this.state.path).map((g) => `${g.cell}/${g.normal}`).join(';');
  }

  /** The critter path changed: modular era bases move their gate to the new entry edge. */
  _onPath() {
    for (const iid of [...this._items.keys()]) this._reassembleIfGateMoved(iid);
    this.world.requestRender();
  }

  /**
   * A loaded modular base whose gate no longer matches the path is built again. On a page load the tiles arrive
   * before the path, and a model still loading when the path arrives is skipped by _onPath: it checks here instead.
   * @returns {boolean} whether the base was built again
   */
  _reassembleIfGateMoved(iid) {
    const item = this._items.get(iid);
    if (!item?.object.userData.modular || item.gates === this._gateKey(item.anchor, item.footprint)) return false;
    const { anchor, footprint, signature, underConstruction } = item;
    this._remove(iid);
    this._add(iid, anchor, footprint, signature, underConstruction);
    return true;
  }

  _addMixer(mixer) {
    this._mixers.add(mixer);
    mixer.update(0); // pose the first frame: it stays visible while the clips stand still
    this._updateTicker();
  }

  /** Pause/resume flames, smoke and flags; without them the map renders on demand. */
  setAmbientEnabled(enabled) {
    this.ambientEnabled = enabled;
    this._updateTicker();
  }

  _updateTicker() {
    const run = this.ambientEnabled && this._mixers.size > 0;
    if (run && !this._stopTicker) {
      this._stopTicker = this.world.addTicker((dt) => {
        for (const m of this._mixers) m.update(dt);
      }, { ambient: true });
    } else if (!run && this._stopTicker) {
      this._stopTicker();
      this._stopTicker = null;
    }
  }

  _remove(iid) {
    const item = this._items.get(iid);
    if (!item) return;
    const mixer = item.object.userData.mixer;
    if (mixer) {
      mixer.stopAllAction();
      this._mixers.delete(mixer);
      this._updateTicker();
    }
    this.world.scene.remove(item.object);
    this.world.scene.remove(item.label);
    item.label.element.remove();
    disposeBuildingPlaceholder(item.object);
    this._items.delete(iid);
  }

  /** Countdown source: the active build of the latest summary. */
  _updateActive() {
    const summary = this._summary;
    const items = store.items;
    const iid = summary?.[QUEUES.buildings.queueKey];
    if (!iid || !items?.buildings?.[iid]) {
      this._active = null;
    } else {
      const q = QUEUES.buildings;
      const { remainSecs } = queueProgress(summary, items.buildings[iid], iid, q.storedKey, q.speedFn);
      const { fullEffort, multiplier } = queueProgress(summary, items.buildings[iid], iid, q.storedKey, q.speedFn);
      this._active = { iid, remainSecs, fullEffort, multiplier: multiplier > 0 ? multiplier : 1, at: performance.now() };
    }
    for (const [id, item] of this._items) {
      if (item.underConstruction && id !== this._active?.iid) this._showPaused(id, item);
    }
    this._tick();
  }

  _tick() {
    const active = this._active;
    const item = active && this._items.get(active.iid);
    if (!item || !item.underConstruction) return;
    const elapsed = isGameFrozen() ? 0 : (performance.now() - active.at) / 1000;
    const remain = Math.max(0, active.remainSecs - elapsed);
    const width = `${effortPct(active.fullEffort, remain * active.multiplier).toFixed(1)}%`;
    item.pause.hidden = true;
    item.text.textContent = fmtSecs(Math.ceil(remain));
    if (item.fill.style.width !== width) {
      item.fill.style.width = width;
      this.world.requestRender();
    }
  }

  destroy() {
    clearInterval(this._timer);
    this._stopTicker?.();
    this._stopTicker = null;
    this.world.controls.removeEventListener('change', this._onZoom);
    for (const iid of [...this._items.keys()]) this._remove(iid);
  }
}
