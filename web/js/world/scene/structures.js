/**
 * Structures layer: towers (HD GLBs), castle and spawnpoint on the map tiles.
 *
 * Diff-based: on every tile change only tiles whose type changed are rebuilt.
 * Loaded models are drawn instanced per type (scene/model_batches.js): the
 * placed copy keeps its nodes for clips and aiming, its meshes are batched.
 * A tower shows a placeholder until its model is loaded. Ambient clips
 * (flags, fire, sparks) loop; aiming and fire clips are driven by the battle
 * controller (P4).
 *
 * Level of detail (scene/lod.js): with far models every copy is drawn either
 * near (as above) or far (assets/3d_far: one instanced body plus the turret),
 * by its size on screen; only near copies run clips. Both turrets are aimed.
 */

import * as THREE from 'three';
import { parseKey } from '../../lib/hex.js';
import { NON_TOWER_TYPES } from '../state/map_state.js';
import { hexToWorld } from './terrain.js';
import { createCastle, createSpawnpoint, createTowerPlaceholder, disposePlaceholder } from './placeholders.js';
import { ModelBatches } from './model_batches.js';
import { aimAt, animatedNodes, clipTargetNode } from './model_loader.js';
import { TILE_TOP, baseModel } from './model_rules.js';
import { isModularBase } from './base_assembly.js';

const PORTAL_MODEL = 'assets/3d/bases/portal.glb';
const PLACEHOLDER_TOWER_HEIGHT = 0.9;

/** Playback speed of the 12 fps flipbook clips (docs/web_integration_fire.md §4). */
const FIRE_TIME_SCALE = 0.5;
const SMOKE_TIME_SCALE = 0.35;

export class StructuresLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} state
   * @param {import('./models.js').ModelCache} models
   * @param {{catalog:Object<string, object>, eraColor:string, era?:string|null, source?:() => Iterable<[string, string]>,
   *          events?:string[], opacity?:number, ambient?:boolean, farModels?:import('./models.js').ModelCache|null}} opts
   *   era: era key of the castle base model (none = placeholder castle);
   *   source: [hex key, structure type] pairs to show (default: the own tiles);
   *   events: MapState events that trigger a sync; opacity < 1 draws see-through
   *   copies (enemy towers, F24); ambient: loop the ambient clips;
   *   farModels: cache of the far (flight level) models, none = every copy stays near.
   */
  constructor(world, state, models, { catalog, eraColor, era = null, source = null, events = ['tiles', 'path'], opacity = 1, ambient = true, farModels = null }) {
    this.world = world;
    this.state = state;
    this.models = models;
    this.farModels = farModels;
    this.catalog = catalog;
    this.eraColor = eraColor;
    this.era = era;
    this._source = source || (() => ownStructures(state.tiles));
    this.opacity = opacity;
    /** @type {Map<THREE.Material, THREE.Material>} shared see-through material copies */
    this._fadedMaterials = new Map();
    this._batches = new ModelBatches(world.scene);
    /** A copy was added: decide its level on the next frame even if the camera stands still. */
    this._lodDirty = false;
    /** Flags/fire/smoke currently drawn (zoom level, see _updateEffects). */
    this._fx = true;
    world.addPreRender(() => {
      this._updateLod();
      this._batches.flush();
    });
    /** @type {Map<string, {type:string, object:THREE.Object3D, instance:object|null}>} */
    this._items = new Map();
    /** @type {Set<THREE.AnimationMixer>} */
    this._mixers = new Set();
    this._stopTicker = null;
    /** Hex key of the tower hidden while it is moved (null = none). */
    this._hidden = null;
    /** Ambient clips (flags, fire) loop while enabled; off = static towers, idle rendering. */
    this.ambientEnabled = ambient;
    /** Number of fire clips currently playing (keeps mixers updating). */
    this._firing = 0;
    for (const event of events) state.on(event, () => this.sync());
  }

  /** Hide one tower (while it is being moved, hex key "q,r") or show all again (null). */
  setHidden(key) {
    this._hidden = key;
    this.sync();
  }

  sync() {
    const seen = new Set();
    for (const [key, type] of this._source()) {
      if (key === this._hidden) continue; // not seen: the loop below removes its copy
      seen.add(key);
      if (this._items.get(key)?.type === type && this._items.get(key).yaw === this._yaw(key, type)) continue;
      this._remove(key);
      this._add(key, type);
    }
    for (const key of [...this._items.keys()]) if (!seen.has(key)) this._remove(key);
    this.world.requestRender();
  }

  /** Castle base follows the era (spectating, era change). */
  setEra(era, color) {
    this.era = era;
    this.eraColor = color;
    for (const [key, item] of this._items) {
      if (item.type === 'castle') {
        this._remove(key);
        this._add(key, 'castle');
      }
    }
    this.world.requestRender();
  }

  /**
   * Castle and spawnpoint models face along the own path: their +Z axis (castle
   * gate, portal passage) points at the adjacent path tile. Hex neighbors lie in
   * multiples of 60°, so the result is one of six exact orientations.
   */
  _yaw(key, type) {
    if (type !== 'castle' && type !== 'spawnpoint') return 0;
    const path = this.state.path;
    const { q, r } = parseKey(key);
    const i = path.findIndex((p) => p.q === q && p.r === r);
    const next = i < 0 ? null : path[i === 0 ? 1 : i - 1];
    if (!next) return 0;
    const from = hexToWorld(q, r);
    const to = hexToWorld(next.q, next.r);
    return Math.atan2(to.x - from.x, to.z - from.z);
  }

  _add(key, type) {
    const { q, r } = parseKey(key);
    const item = { type, object: null, instance: null, yaw: this._yaw(key, type), near: true, firing: 0, far: null };
    if (type === 'castle') item.object = createCastle(this.eraColor);
    else if (type === 'spawnpoint') item.object = createSpawnpoint();
    else item.object = createTowerPlaceholder();
    item.object.position.copy(hexToWorld(q, r));
    item.object.rotation.y = item.yaw;
    this._fade(item.object);
    this.world.scene.add(item.object);
    this._items.set(key, item);

    if (type === 'castle') {
      if (this.era) this._loadModel(key, item, baseModel(this.era), 'base');
      return;
    }
    if (type === 'spawnpoint') {
      this._loadModel(key, item, PORTAL_MODEL, 'portal');
      return;
    }
    const model = !NON_TOWER_TYPES.has(type) && this.catalog[type]?.model;
    if (model) this._loadModel(key, item, model, 'structure', this.catalog[type].scale_factor ?? 1);
  }

  async _loadModel(key, item, model, kind, scaleFactor = 1) {
    let entry;
    let farEntry = null;
    try {
      // near and far together: both are placed with the near transform, which needs the near box
      [entry, farEntry] = await Promise.all([
        this.models.get(model, kind, scaleFactor),
        this.farModels ? this.farModels.get(model, kind, scaleFactor).catch(() => null) : null,
      ]);
    } catch (err) {
      console.warn(`[structures] ${model} failed to load, keeping placeholder:`, err.message);
      return;
    }
    if (this._items.get(key) !== item) return; // tile changed while loading
    // a modular era base (scene/base_assembly.js) fits only the footprint of its BASE_* building: a plain one-tile
    // castle keeps its placeholder
    if (kind === 'base' && isModularBase(entry.scene)) return;
    const instance = this.models.instantiate(entry);
    instance.object.position.copy(item.object.position);
    instance.object.rotation.y = item.yaw;
    this._fade(instance.object);
    this.world.scene.remove(item.object);
    disposePlaceholder(item.object);
    item.object = instance.object;
    item.instance = instance;
    item.entry = entry;
    item.height = (entry.rawBox.max[1] - entry.rawBox.min[1]) * entry.transform.scale;
    const width = Math.max(entry.rawBox.max[0] - entry.rawBox.min[0], entry.rawBox.max[2] - entry.rawBox.min[2]) * entry.transform.scale;
    item.size = Math.max(item.height, width);
    item.center = item.object.position.clone().setY(item.object.position.y + item.height / 2);
    const aimClip = entry.animations.find((c) => c.name === entry.clips.aim);
    item.aimNode = aimClip ? clipTargetNode(instance.root, aimClip) : null;
    item.restQuat = item.aimNode?.quaternion.clone() ?? null;
    this.world.scene.add(instance.object);
    // Low quality (no ambient clips): flags and fire stand still, so they can be batched;
    // morph meshes a fire clip moves stay separate so the shot stays visible.
    const fireClips = entry.animations.filter((c) => entry.clips.fire.includes(c.name));
    item.batch = this._batches.add(entry, instance.object, animatedNodes(instance.root, entry.animations), {
      staticMorphs: !this.ambientEnabled,
      keep: animatedNodes(instance.root, fireClips),
    });
    // Flags, fire and smoke: morph meshes the batches left visible; switched off by zoom (_updateEffects).
    item.fxMeshes = [];
    instance.object.traverse((o) => {
      if (o.isMesh && o.visible && Object.keys(o.geometry.morphAttributes).length) item.fxMeshes.push(o);
    });
    this._lodDirty = true;
    if (farEntry) this._addFar(item, entry, farEntry, aimClip);
    if (instance.mixer) {
      for (const name of entry.clips.ambient) {
        const action = instance.actions[name];
        const flipbook = kind === 'structure' || /flicker/.test(name);
        action.setEffectiveTimeScale(!flipbook ? 1 : /smoke/i.test(name) ? SMOKE_TIME_SCALE : FIRE_TIME_SCALE);
        action.time = Math.random() * action.getClip().duration; // flames out of step
        action.play();
        action.paused = !this.ambientEnabled;
      }
      for (const name of entry.clips.fire) {
        instance.actions[name].setLoop(THREE.LoopOnce, 1);
        instance.actions[name].clampWhenFinished = false;
      }
      instance.mixer.addEventListener('finished', () => {
        this._firing = Math.max(0, this._firing - 1);
        item.firing = Math.max(0, item.firing - 1);
        this._updateTicker();
      });
      this._addMixer(instance.mixer);
    }
    if (!this._fx) this._applyEffects(item, false); // loaded while zoomed out
    this.world.requestRender();
  }

  /**
   * The far model of a placed copy: placed like the near one (same transform), its turret aimed in parallel. Starts
   * detached; the level is decided in _updateLod() on the next frame.
   */
  _addFar(item, entry, farEntry, aimClip) {
    const far = this.farModels.instantiate(farEntry, entry.transform);
    far.object.position.copy(item.object.position);
    far.object.rotation.y = item.yaw;
    this._fade(far.object);
    this.world.scene.add(far.object);
    const farAim = aimClip ? farEntry.animations.find((c) => c.name === aimClip.name) : null;
    const aimNode = farAim ? clipTargetNode(far.root, farAim) : null;
    item.far = {
      object: far.object,
      aimNode,
      restQuat: aimNode?.quaternion.clone() ?? null,
      batch: this._batches.add(farEntry, far.object, animatedNodes(far.root, farEntry.animations)),
    };
    this._batches.setActive(item.far.batch, false);
    item.near = true;
    this._lodDirty = true;
  }

  /** Re-decide near/far of every copy (camera moved or copies were added). Runs right before the batches flush. */
  _updateLod() {
    const view = this.world.lodView;
    if (!view.changed && !this._lodDirty) return;
    this._lodDirty = false;
    this._updateEffects(view);
    for (const item of this._items.values()) {
      if (!item.far) continue;
      const near = view.wantsNear(item.near, 'tower', item.size, item.center);
      if (near !== item.near) this._setNear(item, near);
    }
  }

  /** Zoomed out: do not draw (or animate) flags, fire and smoke — each is a draw call of its own. */
  _updateEffects(view) {
    const on = view.wantsEffects(this._fx);
    if (on === this._fx) return;
    this._fx = on;
    for (const item of this._items.values()) this._applyEffects(item, on);
    this.world.requestRender();
  }

  _applyEffects(item, on) {
    if (!item.fxMeshes?.length) return;
    for (const mesh of item.fxMeshes) mesh.visible = on;
    for (const name of item.entry.clips.ambient) item.instance.actions[name].paused = !on || !this.ambientEnabled;
  }

  _setNear(item, near) {
    item.near = near;
    this._batches.setActive(item.batch, near);
    this._batches.setActive(item.far.batch, !near);
    item.object.visible = near; // what the near copy draws itself (flags, fire)
    this._updateTicker();
  }

  /** See-through layers swap in translucent material copies (shared per original). */
  _fade(object) {
    if (this.opacity >= 1) return;
    object.traverse((o) => {
      if (!o.isMesh) return;
      const swap = (m) => {
        if (!this._fadedMaterials.has(m)) {
          const faded = m.clone();
          faded.transparent = true;
          faded.opacity = m.opacity * this.opacity;
          this._fadedMaterials.set(m, faded);
        }
        return this._fadedMaterials.get(m);
      };
      o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material);
      o.castShadow = false;
    });
  }

  _remove(key) {
    const item = this._items.get(key);
    if (!item) return;
    this.world.scene.remove(item.object);
    if (item.far) {
      this.world.scene.remove(item.far.object);
      this._batches.remove(item.far.batch);
    }
    if (item.instance) {
      // Geometry/materials are shared with the cached model — only stop the mixer.
      this._batches.remove(item.batch);
      item.instance.mixer?.stopAllAction();
      this._mixers.delete(item.instance.mixer);
      this._updateTicker();
    } else {
      disposePlaceholder(item.object);
    }
    this._items.delete(key);
  }

  _addMixer(mixer) {
    this._mixers.add(mixer);
    this._updateTicker();
  }

  /**
   * Quality setting: pause/resume ambient tower animations. Towers loaded while
   * ambient clips were off have their flags/fire batched in the rest pose and
   * keep it (the level is fixed per device; tests switch it off only).
   */
  setAmbientEnabled(enabled) {
    this.ambientEnabled = enabled;
    for (const item of this._items.values()) {
      for (const name of item.entry?.clips.ambient || []) item.instance.actions[name].paused = !enabled;
    }
    this._updateTicker();
    this.world.requestRender();
  }

  // ── Battle hooks ──────────────────────────────────────────

  /** Height of the structure on a tile (projectile origin, debuff icon). */
  heightAt(key) {
    return this._items.get(key)?.height ?? PLACEHOLDER_TOWER_HEIGHT;
  }

  /**
   * World position a projectile leaves the tower from. `yOffset` is the
   * tower's `projectile_y_offset` (fraction of its height, 2D-era tuning).
   */
  projectileOrigin(key, yOffset = 0) {
    const { q, r } = parseKey(key);
    const frac = THREE.MathUtils.clamp(0.55 + yOffset, 0.2, 1.0);
    return hexToWorld(q, r, TILE_TOP + this.heightAt(key) * frac);
  }

  /** Turn the tower's turret toward a world position (no-op without a turret clip). */
  aim(key, target) {
    const item = this._items.get(key);
    if (!item?.aimNode && !item?.far?.aimNode) return;
    const offset = THREE.MathUtils.degToRad(item.entry.override.aim_yaw_offset ?? 0);
    if (item.aimNode) {
      aimAt(item.aimNode, item.restQuat, target, offset);
      this._batches.markDirty(item.batch);
    }
    if (item.far?.aimNode) {
      aimAt(item.far.aimNode, item.far.restQuat, target, offset);
      this._batches.markDirty(item.far.batch);
    }
  }

  /** Play the tower's fire clips once (a shot left this tower). */
  fire(key) {
    const item = this._items.get(key);
    if (!item?.instance?.mixer || !item.near) return; // far copies have no fire clips
    for (const name of item.entry.clips.fire) {
      const action = item.instance.actions[name];
      if (!action.isRunning()) {
        this._firing++; // a restarted clip fires 'finished' only once
        item.firing++;
      }
      action.reset().play();
    }
    this._updateTicker();
  }

  /** Does any copy run clips: near ones, and far ones until their fire clip has finished. */
  _animating() {
    for (const item of this._items.values()) if (item.instance?.mixer && (item.near || item.firing > 0)) return true;
    return false;
  }

  _updateTicker() {
    const run = this._mixers.size > 0 && ((this.ambientEnabled && this._animating()) || this._firing > 0);
    if (run && !this._stopTicker) {
      this._stopTicker = this.world.addTicker((dt) => {
        for (const item of this._items.values()) {
          const mixer = item.instance?.mixer;
          if (!mixer || !(item.near || item.firing > 0)) continue;
          mixer.update(dt);
          this._batches.markDirty(item.batch);
        }
      });
    } else if (!run && this._stopTicker) {
      this._stopTicker();
      this._stopTicker = null;
    }
  }

  /** Number of placed structures and how many still show a placeholder. */
  stats() {
    let placeholders = 0;
    for (const item of this._items.values()) {
      if (!item.instance && item.type !== 'castle' && item.type !== 'spawnpoint') placeholders++;
    }
    let far = 0;
    for (const item of this._items.values()) if (item.far && !item.near) far++;
    return { structures: this._items.size, placeholders, batched: this._batches.stats(), far };
  }
}

/** Structures on the own tiles: everything except empty, void, path and building tiles (see BuildingsLayer). */
function ownStructures(tiles) {
  const out = [];
  for (const [key, tile] of tiles) {
    if (!['empty', 'void', 'path', 'building'].includes(tile.type)) out.push([key, tile.type]);
  }
  return out;
}
