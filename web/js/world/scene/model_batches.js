/**
 * Instanced drawing of placed models (towers, critters): every mesh part of a
 * model type becomes one InstancedMesh shared by all placed copies, so N
 * copies of a type cost as many draw calls as one.
 *
 * Each placed copy keeps its full node hierarchy (for clips and turret
 * aiming) with its batchable meshes hidden; their world matrices are copied
 * into the instance slots — once for static parts, again whenever the copy is
 * marked dirty (animation, aiming). Meshes that cannot be instanced (skinned,
 * morph targets — flags, fire) stay visible in the copy.
 *
 * Level of detail (scene/lod.js): a copy can be taken out of its slots and put
 * back (`setActive`) — the near model and the far model of one placed copy are
 * two handles of which exactly one is active. Far critters pass `morphs: true`:
 * their poses are morph targets, the weights of every copy live in the instanced
 * mesh's morph texture (one row per copy, `setMorph`).
 */

import * as THREE from 'three';

const MIN_CAPACITY = 4;

/**
 * Mesh parts of a placed copy in a stable order (same for every clone of a model).
 * Morph-target meshes only when `staticMorphs` (their morph animation is off) and
 * not in `keep` (meshes whose morphs a clip still drives), or all of them with `morphs`.
 */
function batchableMeshes(root, staticMorphs, keep, morphs) {
  const out = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh) return;
    const morph = Object.keys(o.geometry.morphAttributes).length > 0;
    if (!morph || morphs || (staticMorphs && !keep.has(o))) out.push(o);
  });
  return out;
}

/** The same geometry without morph targets, sharing the GPU buffers (rest pose). */
const _withoutMorphs = new WeakMap();
function restGeometry(geometry) {
  if (!Object.keys(geometry.morphAttributes).length) return geometry;
  if (!_withoutMorphs.has(geometry)) {
    const g = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(geometry.attributes)) g.setAttribute(name, attr);
    g.setIndex(geometry.index);
    for (const grp of geometry.groups) g.addGroup(grp.start, grp.count, grp.materialIndex);
    _withoutMorphs.set(geometry, g);
  }
  return _withoutMorphs.get(geometry);
}

/** Row length of the morph texture of a mesh (1 base influence + one per position target), 0 without targets. */
function morphLength(mesh) {
  const targets = mesh.geometry.morphAttributes.position;
  return targets?.length ? targets.length + 1 : 0;
}

export class ModelBatches {
  /** @param {THREE.Object3D} parent  where the instanced meshes live (the scene) */
  constructor(parent) {
    this.parent = parent;
    /** @type {Map<object, {slots:{mesh:THREE.InstancedMesh, dynamic:boolean, morphLen:number}[], owners:object[]}>} */
    this._types = new Map();
    /** @type {Set<object>} handles whose dynamic parts need a matrix copy */
    this._dirty = new Set();
  }

  /**
   * Draw a placed copy through the batches of its type.
   * @param {object} typeKey  identifies the model (and material variant), e.g. the model cache entry
   * @param {THREE.Object3D} object  the placed copy, already positioned and added to the scene; its matrices are
   *   refreshed from here down before every copy into the slots
   * @param {Set<THREE.Object3D>} animatedNodes  nodes driven by clips or aiming (in this copy)
   * @param {{moving?:boolean, staticMorphs?:boolean, keep?:Set<THREE.Object3D>, morphs?:boolean,
   *          meshRoot?:THREE.Object3D}} [opts]
   *   moving: the whole copy moves (critters) — every part is dynamic;
   *   staticMorphs: morph animations are off (low quality) — batch morph meshes
   *   in their rest pose too, except those in `keep`;
   *   morphs: batch morph meshes WITH their targets, the weights are per copy (`setMorph`);
   *   meshRoot: the subtree the meshes are taken from (default `object`) — near and far model of one copy share an
   *   `object` (a critter's group) but not a `meshRoot`
   * @returns {object} handle for setActive/setMorph/markDirty/remove
   */
  add(typeKey, object, animatedNodes, { moving = false, staticMorphs = false, keep = new Set(), morphs = false, meshRoot = object } = {}) {
    const meshes = batchableMeshes(meshRoot, staticMorphs, keep, morphs);
    let type = this._types.get(typeKey);
    if (!type) {
      type = {
        owners: [],
        slots: meshes.map((m) => {
          const morphLen = morphs ? morphLength(m) : 0;
          return { mesh: this._createInstanced(m, MIN_CAPACITY, morphLen), dynamic: false, morphLen };
        }),
      };
      this._types.set(typeKey, type);
    }
    meshes.forEach((m, k) => {
      m.visible = false;
      if (moving) type.slots[k].dynamic = true;
      for (let o = m; o && o !== object; o = o.parent) {
        if (animatedNodes.has(o)) type.slots[k].dynamic = true;
      }
    });
    const handle = {
      type, index: -1, meshes, object, removed: false,
      morph: new Float32Array(Math.max(0, ...type.slots.map((s) => s.morphLen - 1))),
    };
    this._attach(handle);
    return handle;
  }

  /** Copy the moving parts of this copy into its slots before the next frame. */
  markDirty(handle) {
    if (handle) this._dirty.add(handle);
  }

  /** Copy matrices of all dirty copies (call right before rendering). */
  flush() {
    for (const handle of this._dirty) {
      if (handle.index < 0) continue;
      handle.object.updateMatrixWorld(true);
      this._copy(handle, true);
    }
    this._dirty.clear();
  }

  /** Take a copy out of its slots (off) or put it back (on); a removed handle stays out. */
  setActive(handle, on) {
    if (!handle || handle.removed) return;
    if (on) {
      if (handle.index < 0) this._attach(handle);
    } else {
      this._detach(handle);
    }
  }

  /** Morph weights of a copy (one per target; `morphs: true` batches), written into its row of the morph texture. */
  setMorph(handle, weights) {
    if (!handle) return;
    const n = Math.min(handle.morph.length, weights.length);
    for (let i = 0; i < n; i++) handle.morph[i] = weights[i];
    if (handle.index < 0) return;
    for (const slot of handle.type.slots) if (slot.morphLen) this._writeRow(slot, handle.index, handle.morph);
  }

  /** Forget a copy for good (safe to call twice). */
  remove(handle) {
    if (!handle) return;
    handle.removed = true;
    this._detach(handle);
  }

  /** Draw calls (instanced meshes with at least one copy) and copies drawn. */
  stats() {
    let meshes = 0;
    let copies = 0;
    for (const type of this._types.values()) {
      if (type.owners.length) meshes += type.slots.length;
      copies += type.owners.length;
    }
    return { meshes, copies };
  }

  _attach(handle) {
    const { type } = handle;
    handle.index = type.owners.length;
    type.owners.push(handle);
    this._ensureCapacity(type);
    handle.object.updateMatrixWorld(true);
    this._copy(handle, false);
    this._sync(type);
  }

  _detach(handle) {
    if (handle.index < 0) return;
    const { type } = handle;
    const last = type.owners.length - 1;
    const moved = type.owners[last];
    const m = new THREE.Matrix4();
    for (const slot of type.slots) {
      const { mesh } = slot;
      if (handle.index !== last) {
        mesh.getMatrixAt(last, m);
        mesh.setMatrixAt(handle.index, m);
        if (slot.morphLen) {
          const data = mesh.morphTexture.image.data;
          data.copyWithin(handle.index * slot.morphLen, last * slot.morphLen, (last + 1) * slot.morphLen);
          mesh.morphTexture.needsUpdate = true;
        }
      }
      mesh.count = last;
      mesh.instanceMatrix.needsUpdate = true;
    }
    type.owners[handle.index] = moved;
    moved.index = handle.index;
    type.owners.pop();
    handle.index = -1;
    this._dirty.delete(handle);
    this._sync(type);
  }

  /** An instanced mesh without copies is not drawn (it would still cost CPU for state setup). */
  _sync(type) {
    for (const { mesh } of type.slots) mesh.visible = mesh.count > 0;
  }

  _copy(handle, dynamicOnly) {
    handle.type.slots.forEach((slot, k) => {
      if (dynamicOnly && !slot.dynamic) return;
      slot.mesh.setMatrixAt(handle.index, handle.meshes[k].matrixWorld);
      slot.mesh.instanceMatrix.needsUpdate = true;
      if (!dynamicOnly && slot.morphLen) this._writeRow(slot, handle.index, handle.morph);
    });
  }

  _writeRow(slot, index, weights) {
    const texture = slot.mesh.morphTexture;
    const data = texture.image.data;
    const base = index * slot.morphLen;
    data[base] = 1; // glTF morph targets are relative: the base mesh always counts fully
    for (let i = 0; i < slot.morphLen - 1; i++) data[base + 1 + i] = weights[i] ?? 0;
    texture.needsUpdate = true;
  }

  /**
   * @param {THREE.Mesh} template
   * @param {number} capacity
   * @param {number} morphLen  row length of the morph texture, 0 = no per-instance morphs. The texture must exist from the
   *   start and have a row per slot of capacity: three only creates it in setMorphAt, sized by `count`, and an instanced
   *   mesh with morph targets but without the texture fails to render.
   */
  _createInstanced(template, capacity, morphLen = 0) {
    const geometry = morphLen ? template.geometry : restGeometry(template.geometry);
    const mesh = new THREE.InstancedMesh(geometry, template.material, capacity);
    mesh.count = 0;
    mesh.visible = false;
    mesh.castShadow = template.castShadow;
    mesh.receiveShadow = template.receiveShadow;
    mesh.frustumCulled = false; // instances spread over the whole map
    if (morphLen) {
      const data = new Float32Array(morphLen * capacity);
      for (let i = 0; i < capacity; i++) data[i * morphLen] = 1;
      mesh.morphTexture = new THREE.DataTexture(data, morphLen, capacity, THREE.RedFormat, THREE.FloatType);
      mesh.morphTexture.needsUpdate = true;
    }
    this.parent.add(mesh);
    return mesh;
  }

  /** Grow all slots of a type when its copies no longer fit. */
  _ensureCapacity(type) {
    const needed = type.owners.length;
    type.slots.forEach((slot) => {
      if (needed > slot.mesh.instanceMatrix.count) {
        const bigger = this._createInstanced(slot.mesh, Math.max(MIN_CAPACITY, needed * 2), slot.morphLen);
        const m = new THREE.Matrix4();
        for (let i = 0; i < slot.mesh.count; i++) {
          slot.mesh.getMatrixAt(i, m);
          bigger.setMatrixAt(i, m);
        }
        if (slot.morphLen) {
          bigger.morphTexture.image.data.set(slot.mesh.morphTexture.image.data);
          bigger.morphTexture.needsUpdate = true;
        }
        this.parent.remove(slot.mesh);
        slot.mesh.dispose(); // instance buffers only; geometry/material are shared
        slot.mesh = bigger;
      }
      slot.mesh.count = needed;
    });
  }
}
