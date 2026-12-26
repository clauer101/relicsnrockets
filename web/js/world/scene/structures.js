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
 */

import { seatHeight } from './ground.js';
import * as THREE from 'three';
import { parseKey } from '../../lib/hex.js';
import { NON_TOWER_TYPES } from '../state/map_state.js';
import { hexToWorld } from './terrain.js';
import {
  createBuildingPlaceholder, createCastle, createSpawnpoint, createTowerPlaceholder, disposeBuildingPlaceholder, disposePlaceholder,
} from './placeholders.js';
import { harborsInView } from '../rules/harbor_rules.js';
import { DRY_LINKS } from './harbor_assembly.js';
import { showBuildingModel } from './building_models.js';
import { ModelBatches } from './model_batches.js';
import { aimAt, animatedNodes, clipTargetNode } from './model_loader.js';
import { TILE_TOP, baseModel } from './model_rules.js';
import { isModularBase } from './base_assembly.js';

const PORTAL_MODEL = 'assets/3d/bases/portal.glb';
const PLACEHOLDER_TOWER_HEIGHT = 0.9;

/** Playback speed of the 12 fps flipbook clips (docs/web_integration_fire.md §4). */
const FIRE_TIME_SCALE = 0.5;
const SMOKE_TIME_SCALE = 0.05;

export class StructuresLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} state
   * @param {import('./models.js').ModelCache} models
   * @param {{catalog:Object<string, object>, eraColor:string, era?:string|null, source?:() => Iterable<[string, string]>,
   *          events?:string[], opacity?:number, ambient?:boolean}} opts
   *   era: era key of the castle base model (none = placeholder castle);
   *   source: [hex key, structure type] pairs to show (default: the own tiles);
   *   events: MapState events that trigger a sync; opacity < 1 draws see-through
   *   copies (enemy towers, F24); ambient: loop the ambient clips;
   */
  constructor(world, state, models, { catalog, eraColor, era = null, source = null, events = ['tiles', 'path', 'gates'], opacity = 1, ambient = true }) {
    this.world = world;
    this.state = state;
    this.models = models;
    this.catalog = catalog;
    this.eraColor = eraColor;
    this.era = era;
    /** Set by the owner of layers that follow the castle era. @type {(() => void)|null} */
    this.onEraChange = null;
    this._source = source || (() => ownStructures(state.tiles));
    this.opacity = opacity;
    /** @type {Map<THREE.Material, THREE.Material>} shared see-through material copies */
    this._fadedMaterials = new Map();
    this._batches = new ModelBatches(world.scene);
    world.addPreRender(() => this._batches.flush());
    /** @type {Map<string, {type:string, object:THREE.Object3D, instance:object|null}>} */
    this._items = new Map();
    /** @type {Set<THREE.AnimationMixer>} */
    this._mixers = new Set();
    this._stopTicker = null;
    /** Hex key of the tower hidden while it is moved (null = none). */
    this._hidden = null;
    /** Ambient clips (fire, smoke, flags) loop while enabled; off = static towers, idle rendering. */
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
      // not seen: the loop below removes its copy. A city gate takes the place of the spawnpoint.
      if (key === this._hidden || (type === 'spawnpoint' && this.state.gated.has(key))) continue;
      seen.add(key);
      if (this._items.get(key)?.type === type && this._items.get(key).yaw === this._yaw(key, type)) continue;
      this._remove(key);
      if (this.catalog[type]?.waterside) this._addHarbor(key, type);
      else this._add(key, type);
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
    this.onEraChange?.();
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
    const item = { type, object: null, instance: null, yaw: this._yaw(key, type), firing: 0 };
    if (type === 'castle') item.object = createCastle(this.eraColor);
    else if (type === 'spawnpoint') item.object = createSpawnpoint();
    else item.object = createTowerPlaceholder();
    item.object.position.copy(hexToWorld(q, r, TILE_TOP + seatHeight([{ q, r }])));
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

  /** A neighbor's harbor: put together for the water around it, as the own one (scene/buildings.js). */
  _addHarbor(key, type) {
    const { q, r } = parseKey(key);
    const links = harborsInView(this.state, this.catalog).get(key) ?? null;
    const footprint = [{ dq: 0, dr: 0 }]; // foreign buildings come tile by tile
    // Dry tile of a harbor whose tiles at the water are still in the fog: no docks on land
    const drawn = links ?? (this.state.terrain.size ? DRY_LINKS : null);
    const object = createBuildingPlaceholder(footprint, { opacity: this.opacity });
    const item = { type, object, instance: null, yaw: 0, firing: 0, building: true, mixer: null };
    object.position.copy(hexToWorld(q, r, TILE_TOP + (links ? 0 : seatHeight([{ q, r }]))));
    this.world.scene.add(object);
    this._items.set(key, item);
    showBuildingModel(this.models, object, this.catalog[type].model, footprint, { anchor: { q, r }, links: drawn && [drawn] }).then((shown) => {
      if (!shown || this._items.get(key) !== item) return;
      item.mixer = object.userData.mixer ?? null;
      if (item.mixer) {
        item.mixer.update(0); // pose the first frame: it stays visible while the clips stand still
        this._addMixer(item.mixer);
      }
      this.world.requestRender();
    });
  }

  async _loadModel(key, item, model, kind, scaleFactor = 1) {
    let entry;
    try {
      entry = await this.models.get(model, kind, scaleFactor);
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
    // Low quality (no ambient clips): flags, fire and smoke stand still, so they can be batched;
    // morph meshes a fire clip moves stay separate so the shot stays visible.
    const fireClips = entry.animations.filter((c) => entry.clips.fire.includes(c.name));
    item.batch = this._batches.add(entry, instance.object, animatedNodes(instance.root, entry.animations), {
      staticMorphs: !this.ambientEnabled,
      keep: animatedNodes(instance.root, fireClips),
    });
    if (instance.mixer) {
      for (const name of entry.clips.ambient) {
        const action = instance.actions[name];
        const flipbook = kind === 'structure' || /flicker/.test(name);
        action.setEffectiveTimeScale(!flipbook ? 1 : /smoke/i.test(name) ? SMOKE_TIME_SCALE : FIRE_TIME_SCALE);
        action.time = Math.random() * action.getClip().duration; // flames out of step
        action.play();
      }
      this._pauseAmbient(item);
      // Pose the first frame: a flipbook without weights shows nothing while the clips stand still
      instance.mixer.update(0);
      this._batches.markDirty(item.batch);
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
    this.world.requestRender();
  }

  /** Ambient clips loop all the time, unless the quality profile switches them off. */
  _pauseAmbient(item) {
    const paused = !this.ambientEnabled;
    for (const name of item.entry?.clips.ambient || []) item.instance.actions[name].paused = paused;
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
    if (item.instance) {
      // Geometry/materials are shared with the cached model — only stop the mixer.
      this._batches.remove(item.batch);
      item.instance.mixer?.stopAllAction();
      this._mixers.delete(item.instance.mixer);
      this._updateTicker();
    } else if (item.building) {
      item.mixer?.stopAllAction();
      this._mixers.delete(item.mixer);
      this._updateTicker();
      disposeBuildingPlaceholder(item.object);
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
    for (const item of this._items.values()) this._pauseAmbient(item);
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
    return hexToWorld(q, r, TILE_TOP + seatHeight([{ q, r }]) + this.heightAt(key) * frac);
  }

  /** Turn the tower's turret toward a world position (no-op without a turret clip). */
  aim(key, target) {
    const item = this._items.get(key);
    if (!item?.aimNode) return;
    aimAt(item.aimNode, item.restQuat, target, THREE.MathUtils.degToRad(item.entry.override.aim_yaw_offset ?? 0));
    this._batches.markDirty(item.batch);
  }

  /** Play the tower's fire clips once (a shot left this tower). */
  fire(key) {
    const item = this._items.get(key);
    if (!item?.instance?.mixer) return;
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

  /** Does any copy loop an ambient clip? Aim and fire clips alone keep nothing running. */
  _animating() {
    for (const item of this._items.values()) {
      const { instance, entry } = item;
      if (item.mixer && this.ambientEnabled) return true; // harbor
      if (instance?.mixer && entry.clips.ambient.some((name) => !instance.actions[name].paused)) return true;
    }
    return false;
  }

  _updateTicker() {
    const run = this._mixers.size > 0 && (this._animating() || this._firing > 0);
    if (run && !this._stopTicker) {
      this._stopTicker = this.world.addTicker((dt) => {
        for (const item of this._items.values()) {
          if (this.ambientEnabled) item.mixer?.update(dt); // harbor
          const mixer = item.instance?.mixer;
          if (!mixer) continue;
          mixer.update(dt);
          this._batches.markDirty(item.batch);
        }
      }, { ambient: true });
    } else if (!run && this._stopTicker) {
      this._stopTicker();
      this._stopTicker = null;
      this.world.requestRender(); // the last pose may not be drawn yet
    }
  }

  /** Number of placed structures and how many still show a placeholder. */
  stats() {
    let placeholders = 0;
    for (const item of this._items.values()) {
      if (!item.instance && !item.building && item.type !== 'castle' && item.type !== 'spawnpoint') placeholders++;
    }
    return { structures: this._items.size, placeholders, batched: this._batches.stats() };
  }
}

/** Structures on the own tiles: everything except empty, void, path and building tiles (see BuildingsLayer). */
function ownStructures(tiles) {
  const out = [];
  for (const [key, tile] of tiles) {
    if (!['empty', 'void', 'path', 'building', 'slope'].includes(tile.type)) out.push([key, tile.type]);
  }
  return out;
}
