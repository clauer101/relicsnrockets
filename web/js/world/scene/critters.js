/**
 * Critters layer (F15): one placed model per battle critter, moved along the
 * battle path with the shared smoothing (never ahead of the server), turned
 * smoothly into the walking direction, with its embedded walk clip looping.
 *
 * Model lookup: catalog[iid].model. Rulers, CARGO and critters whose model is
 * still loading show procedural placeholders. Rigid parts (vehicles, weapons)
 * are drawn instanced per critter type (scene/model_batches.js); skinned
 * bodies cannot be instanced and are drawn per critter. Critters cast no real
 * shadows (that would draw them twice); a blob shadow under each one is drawn
 * for all critters in one call.
 */

import * as THREE from 'three';
import { critterHexPos } from '../../lib/hex.js';
import { advanceRenderProgress } from '../../lib/critter_motion.js';
import { hexToWorld } from './terrain.js';
import { createCargoPlaceholder, createCritterPlaceholder, createRulerPlaceholder, disposePlaceholder } from './placeholders.js';
import { ModelBatches } from './model_batches.js';
import { BlobShadows } from './blob_shadows.js';

const TURN_RATE = 10;          // yaw smoothing (1/s)
const LOOKAHEAD = 0.25;        // fraction of one path segment used for the heading
const PLACEHOLDER_HEIGHT = { critter: 0.6, ruler: 0.85, cargo: 0.55 };
const PLACEHOLDER_SHADOW = 0.3;   // blob shadow radius of placeholders (× scale)
const SHADOW_FOOTPRINT = 0.45;    // blob shadow radius as a share of the model's widest extent

export class CrittersLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} mapState
   * @param {import('../state/battle_state.js').BattleState} battle
   * @param {import('./models.js').ModelCache} models
   * @param {{catalog:Object<string, object>}} opts
   */
  constructor(world, mapState, battle, models, { catalog }) {
    this.world = world;
    this.mapState = mapState;
    this.battle = battle;
    this.models = models;
    this.catalog = catalog;
    /** @type {Map<number, {group:THREE.Group, inner:THREE.Object3D, height:number, mixer:THREE.AnimationMixer|null, yaw:number|null, placeholder:boolean}>} */
    this._items = new Map();
    this._v = new THREE.Vector3();
    this._batches = new ModelBatches(world.scene);
    world.addPreRender(() => this._batches.flush());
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
      item.mixer?.update(dt * this.battle.playbackSpeed);
      this._batches.markDirty(item.batch);
    }
    this._shadows.update([...this._items.values()].map((i) => ({ position: i.group.position, radius: i.shadow })));
  }

  /** World position of a critter's visual center (shot targets). */
  centerOf(cid) {
    const item = this._items.get(cid);
    if (!item) return null;
    return item.group.position.clone().setY(item.group.position.y + item.height * 0.55);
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
    if ((critter.sprite_key || '').startsWith('ruler_')) return 'ruler';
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
    };
    this._items.set(cid, item);

    const model = kind === 'critter' && this.catalog[critter.iid]?.model;
    if (model) this._load(cid, item, model, scale);
    return item;
  }

  async _load(cid, item, model, scale) {
    let entry;
    try {
      entry = await this.models.get(model, 'critter');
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
    item.batch = this._batches.add(entry, item.group, new Set(), { moving: true });
    item.inner = instance.object;
    item.placeholder = false;
    const b = entry.rawBox;
    item.height = (b.max[1] - b.min[1]) * entry.transform.scale * scale;
    item.shadow = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) * entry.transform.scale * scale * SHADOW_FOOTPRINT;
    if (instance.mixer && entry.clips.walk) {
      instance.actions[entry.clips.walk].play();
      item.mixer = instance.mixer;
    }
  }

  _remove(cid) {
    const item = this._items.get(cid);
    if (!item) return;
    this.world.scene.remove(item.group);
    if (item.batch) this._batches.remove(item.batch);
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
