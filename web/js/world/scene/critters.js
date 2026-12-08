/**
 * Critters layer (F15): one placed model per battle critter, moved along the
 * battle path with the shared smoothing (never ahead of the server), turned
 * smoothly into the walking direction, with its embedded walk clip looping.
 *
 * Model lookup: catalog[iid].model for critters, rulers[id].model for rulers
 * (matched by sprite_key). CARGO and models still loading show procedural placeholders. Rigid parts (vehicles, weapons)
 * are drawn instanced per critter type (scene/model_batches.js); skinned
 * bodies cannot be instanced and are drawn per critter. Critters cast no real
 * shadows (that would draw them twice); a blob shadow under each one is drawn
 * for all critters in one call.
 *
 * Level of detail (scene/lod.js): with far models a critter is drawn either near
 * (the model above) or far — one static mesh per type whose walk cycle is a set
 * of poses (morph targets) blended per instance, no skeleton, no mixer. The
 * level follows its size on screen; the walk phase carries over.
 */

import * as THREE from 'three';
import { critterHexPos } from '../../lib/hex.js';
import { advanceRenderProgress } from '../../lib/critter_motion.js';
import { hexToWorld } from './terrain.js';
import { createCargoPlaceholder, createCritterPlaceholder, createRulerPlaceholder, disposePlaceholder } from './placeholders.js';
import { ModelBatches } from './model_batches.js';
import { BlobShadows } from './blob_shadows.js';
import { poseWeights } from './lod.js';

const TURN_RATE = 10;          // yaw smoothing (1/s)
const LOOKAHEAD = 0.25;        // fraction of one path segment used for the heading
const PLACEHOLDER_HEIGHT = { critter: 0.6, ruler: 0.85, cargo: 0.55 };
const PLACEHOLDER_SHADOW = 0.3;   // blob shadow radius of placeholders (× scale)
const SHADOW_FOOTPRINT = 0.45;    // blob shadow radius as a share of the model's widest extent

/** A battle critter is a ruler (is_ruler; recordings from before it was sent: the ruler sprite). */
export function isRulerCritter(critter) {
  return !!critter.is_ruler || (critter.sprite_key || '').startsWith('ruler_');
}

export class CrittersLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} mapState
   * @param {import('../state/battle_state.js').BattleState} battle
   * @param {import('./models.js').ModelCache} models
   * @param {{catalog:Object<string, object>, rulers?:Object<string, object>, farModels?:import('./models.js').ModelCache|null}} opts
   *   rulers: item catalog rulers (keyed by ruler id, each with model and sprite_key)
   *   farModels: cache of the far (flight level) models, none = every critter stays near
   */
  constructor(world, mapState, battle, models, { catalog, rulers = {}, farModels = null }) {
    this.world = world;
    this.mapState = mapState;
    this.battle = battle;
    this.models = models;
    this.farModels = farModels;
    this.catalog = catalog;
    this.rulers = rulers;
    /** @type {Map<number, {group:THREE.Group, inner:THREE.Object3D, height:number, mixer:THREE.AnimationMixer|null, yaw:number|null, placeholder:boolean}>} */
    this._items = new Map();
    this._v = new THREE.Vector3();
    this._batches = new ModelBatches(world.scene);
    world.addPreRender(() => {
      this._updateLod();
      this._batches.flush();
    });
    this._shadows = new BlobShadows(world.scene);
  }

  /** Per-frame update (called by the battle controller's ticker). */
  update(dt) {
    const path = this.mapState.path;
    for (const cid of [...this._items.keys()]) if (!this.battle.critters.has(cid)) this._remove(cid);
    if (path.length < 2) return;

    const dtMs = dt * 1000 * this.battle.playbackSpeed;
    const lookahead = LOOKAHEAD / (path.length - 1);
    for (const [cid, critter] of this.battle.critters) {
      if (!critter.iid) continue;
      const item = this._items.get(cid) || this._add(cid, critter);
      const progress = advanceRenderProgress(critter, dtMs);
      const here = critterHexPos(path, progress);
      const ahead = critterHexPos(path, Math.min(1, progress + lookahead));
      item.group.position.copy(hexToWorld(here.q, here.r));
      const target = hexToWorld(ahead.q, ahead.r);
      const dx = target.x - item.group.position.x;
      const dz = target.z - item.group.position.z;
      if (dx * dx + dz * dz > 1e-8) {
        const yaw = Math.atan2(dx, dz);
        if (item.yaw === null) item.yaw = yaw;
        const diff = Math.atan2(Math.sin(yaw - item.yaw), Math.cos(yaw - item.yaw));
        item.yaw += diff * Math.min(1, dt * TURN_RATE);
        item.group.rotation.y = item.yaw;
      }
      const step = dt * this.battle.playbackSpeed;
      if (item.far) item.animTime += step;
      if (item.far && !item.near) {
        poseWeights(item.animTime / item.loop, item.far.poses, item.far.weights);
        this._batches.setMorph(item.far.batch, item.far.weights);
        this._batches.markDirty(item.far.batch);
      } else {
        item.mixer?.update(step);
        this._batches.markDirty(item.batch);
      }
    }
    this._shadows.update([...this._items.values()].map((i) => ({ position: i.group.position, radius: i.shadow })));
  }

  /** World position of a critter's visual center (shot targets). */
  centerOf(cid) {
    const item = this._items.get(cid);
    if (!item) return null;
    return item.group.position.clone().setY(item.group.position.y + item.height * 0.55);
  }

  /** Ground position and smoothed heading (yaw, 0 = +z) of a critter, or null. */
  poseOf(cid) {
    const item = this._items.get(cid);
    if (!item) return null;
    return { position: item.group.position, yaw: item.yaw ?? 0, height: item.height };
  }

  /** World position just above a critter (health bar anchor). */
  topOf(cid) {
    const item = this._items.get(cid);
    if (!item) return null;
    return item.group.position.clone().setY(item.group.position.y + item.height + 0.12);
  }

  get count() {
    return this._items.size;
  }

  /** Instanced rigid parts (draw calls) and critters drawn through them. */
  batchStats() {
    return this._batches.stats();
  }

  _kindOf(critter) {
    if (isRulerCritter(critter)) return 'ruler';
    if (critter.iid === 'CARGO') return 'cargo';
    return 'critter';
  }

  _add(cid, critter) {
    const kind = this._kindOf(critter);
    const scale = critter.scale ?? 1;
    const group = new THREE.Group();
    const placeholder = kind === 'ruler' ? createRulerPlaceholder() : kind === 'cargo' ? createCargoPlaceholder() : createCritterPlaceholder();
    placeholder.scale.setScalar(scale);
    placeholder.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    group.add(placeholder);
    this.world.scene.add(group);
    const item = {
      group, inner: placeholder, height: PLACEHOLDER_HEIGHT[kind] * scale, shadow: PLACEHOLDER_SHADOW * scale,
      mixer: null, yaw: null, placeholder: true,
      near: true, far: null, animTime: 0, loop: 1, size: 0,
    };
    this._items.set(cid, item);

    const model = this._modelOf(critter, kind);
    if (model) this._load(cid, item, model, scale);
    return item;
  }

  /** Logical model path of a battle critter; '' = placeholder only (CARGO, or no model configured). */
  _modelOf(critter, kind) {
    if (kind === 'cargo') return '';
    if (kind === 'ruler') {
      return Object.values(this.rulers).find((r) => r.sprite_key === critter.sprite_key)?.model || '';
    }
    return this.catalog[critter.iid]?.model || '';
  }

  async _load(cid, item, model, scale) {
    let entry;
    let farEntry = null;
    try {
      // near and far together: both are placed with the near transform, which needs the near box
      [entry, farEntry] = await Promise.all([
        this.models.get(model, 'critter'),
        this.farModels ? this.farModels.get(model, 'critter').catch(() => null) : null,
      ]);
    } catch (err) {
      console.warn(`[critters] ${model} failed to load, keeping placeholder:`, err.message);
      return;
    }
    if (this._items.get(cid) !== item) return; // critter gone meanwhile
    const instance = this.models.instantiate(entry);
    instance.object.scale.setScalar(scale);
    instance.object.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    item.group.remove(item.inner);
    disposePlaceholder(item.inner);
    item.group.add(instance.object);
    item.batch = this._batches.add(entry, item.group, new Set(), { moving: true, meshRoot: instance.object });
    item.inner = instance.object;
    item.placeholder = false;
    const b = entry.rawBox;
    item.height = (b.max[1] - b.min[1]) * entry.transform.scale * scale;
    const extent = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) * entry.transform.scale * scale;
    item.shadow = extent * SHADOW_FOOTPRINT;
    item.size = Math.max(item.height, extent);
    const walk = entry.animations.find((c) => c.name === entry.clips.walk);
    item.loop = walk?.duration || 1;
    item.animTime = Math.random() * item.loop; // critters of one type out of step
    if (instance.mixer && entry.clips.walk) {
      const action = instance.actions[entry.clips.walk];
      action.time = item.animTime;
      action.play();
      item.mixer = instance.mixer;
    }
    if (farEntry) this._addFar(item, entry, farEntry, scale);
  }

  /** The far model of a critter: under the same group, detached until _updateLod() decides. */
  _addFar(item, entry, farEntry, scale) {
    const far = this.farModels.instantiate(farEntry, entry.transform);
    far.object.scale.setScalar(scale);
    far.object.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    item.group.add(far.object);
    let targets = 0;
    far.object.traverse((o) => {
      if (o.isMesh) targets = Math.max(targets, o.geometry.morphAttributes.position?.length ?? 0);
    });
    item.far = {
      object: far.object,
      poses: targets + 1,
      weights: new Float32Array(targets),
      batch: this._batches.add(farEntry, item.group, new Set(), { moving: true, morphs: true, meshRoot: far.object }),
    };
    this._batches.setActive(item.far.batch, false);
    item.near = true;
  }

  /** Decide near/far of every critter (they move every frame). Runs right before the batches flush. */
  _updateLod() {
    const view = this.world.lodView;
    for (const item of this._items.values()) {
      if (!item.far) continue;
      this._v.copy(item.group.position);
      this._v.y += item.height / 2;
      const near = view.wantsNear(item.near, 'critter', item.size, this._v);
      if (near !== item.near) this._setNear(item, near);
    }
  }

  _setNear(item, near) {
    item.near = near;
    if (near && item.mixer) item.mixer.setTime(item.animTime); // same step of the walk cycle as the far pose; before attaching
    item.inner.visible = near; // the skinned body: not drawn (and not skinned) while far
    this._batches.setActive(item.batch, near);
    this._batches.setActive(item.far.batch, !near);
  }

  _remove(cid) {
    const item = this._items.get(cid);
    if (!item) return;
    this.world.scene.remove(item.group);
    if (item.batch) this._batches.remove(item.batch);
    if (item.far) this._batches.remove(item.far.batch);
    item.mixer?.stopAllAction();
    if (item.placeholder) disposePlaceholder(item.inner);
    // Geometry/materials are shared with the cached model, but every clone has its
    // own skeletons whose bone textures live on the GPU until disposed.
    else item.inner.traverse((o) => o.isSkinnedMesh && o.skeleton.dispose());
    this._items.delete(cid);
  }

  /** Remove all critter instances (battle end, leaving a replay). */
  clear() {
    for (const cid of [...this._items.keys()]) this._remove(cid);
    this._shadows.update([]);
  }
}
