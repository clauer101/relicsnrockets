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
 */

import * as THREE from 'three';

const MIN_CAPACITY = 4;

/**
 * Mesh parts of a placed copy in a stable order (same for every clone of a model).
 * Morph-target meshes only when `staticMorphs` (their morph animation is off) and
 * not in `keep` (meshes whose morphs a clip still drives).
 */
function batchableMeshes(root, staticMorphs, keep) {
  const out = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh) return;
    const morph = Object.keys(o.geometry.morphAttributes).length > 0;
    if (!morph || (staticMorphs && !keep.has(o))) out.push(o);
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

export class ModelBatches {
  /** @param {THREE.Object3D} parent  where the instanced meshes live (the scene) */
  constructor(parent) {
    this.parent = parent;
    /** @type {Map<object, {slots:{mesh:THREE.InstancedMesh, dynamic:boolean}[], owners:object[]}>} */
    this._types = new Map();
    /** @type {Set<object>} handles whose dynamic parts need a matrix copy */
    this._dirty = new Set();
  }

  /**
   * Draw a placed copy through the batches of its type.
   * @param {object} typeKey  identifies the model (and material variant), e.g. the model cache entry
   * @param {THREE.Object3D} object  the placed copy, already positioned and added to the scene
   * @param {Set<THREE.Object3D>} animatedNodes  nodes driven by clips or aiming (in this copy)
   * @param {{moving?:boolean, staticMorphs?:boolean, keep?:Set<THREE.Object3D>}} [opts]
   *   moving: the whole copy moves (critters) — every part is dynamic;
   *   staticMorphs: morph animations are off (low quality) — batch morph meshes
   *   in their rest pose too, except those in `keep`
   * @returns {object} handle for markDirty/remove
   */
  add(typeKey, object, animatedNodes, { moving = false, staticMorphs = false, keep = new Set() } = {}) {
    const meshes = batchableMeshes(object, staticMorphs, keep);
    let type = this._types.get(typeKey);
    if (!type) {
      type = {
        owners: [],
        slots: meshes.map((m) => ({ mesh: this._createInstanced(m, MIN_CAPACITY), dynamic: false })),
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
    const handle = { type, index: type.owners.length, meshes, object };
    type.owners.push(handle);
    this._ensureCapacity(type);
    object.updateMatrixWorld(true);
    this._copy(handle, false);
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

  remove(handle) {
    const { type } = handle;
    const last = type.owners.length - 1;
    const moved = type.owners[last];
    const m = new THREE.Matrix4();
    for (const { mesh } of type.slots) {
      if (handle.index !== last) {
        mesh.getMatrixAt(last, m);
        mesh.setMatrixAt(handle.index, m);
      }
      mesh.count = last;
      mesh.instanceMatrix.needsUpdate = true;
    }
    type.owners[handle.index] = moved;
    moved.index = handle.index;
    type.owners.pop();
    handle.index = -1;
    this._dirty.delete(handle);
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

  _copy(handle, dynamicOnly) {
    handle.type.slots.forEach(({ mesh, dynamic }, k) => {
      if (dynamicOnly && !dynamic) return;
      mesh.setMatrixAt(handle.index, handle.meshes[k].matrixWorld);
      mesh.instanceMatrix.needsUpdate = true;
    });
  }

  _createInstanced(template, capacity) {
    const mesh = new THREE.InstancedMesh(restGeometry(template.geometry), template.material, capacity);
    mesh.count = 0;
    mesh.castShadow = template.castShadow;
    mesh.receiveShadow = template.receiveShadow;
    mesh.frustumCulled = false; // instances spread over the whole map
    this.parent.add(mesh);
    return mesh;
  }

  /** Grow all slots of a type when its copies no longer fit. */
  _ensureCapacity(type) {
    const needed = type.owners.length;
    type.slots.forEach((slot) => {
      if (needed > slot.mesh.instanceMatrix.count) {
        const bigger = this._createInstanced(slot.mesh, Math.max(MIN_CAPACITY, needed * 2));
        const m = new THREE.Matrix4();
        for (let i = 0; i < slot.mesh.count; i++) {
          slot.mesh.getMatrixAt(i, m);
          bigger.setMatrixAt(i, m);
        }
        this.parent.remove(slot.mesh);
        slot.mesh.dispose(); // instance buffers only; geometry/material are shared
        slot.mesh = bigger;
      }
      slot.mesh.count = needed;
    });
  }
}
