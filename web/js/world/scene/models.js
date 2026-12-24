/**
 * Model cache for the 3D world: each GLB is loaded once per session, prepared
 * once (normalization, draw-call reduction) and instantiated per map tile.
 *
 * Draw-call reduction (towers: 130–770 primitives each, critters up to 131): meshes are
 * grouped by their nearest animated ancestor (the nodes the clips drive) and
 * merged per material within each group. Animations keep working because the
 * animated nodes stay in the hierarchy and carry their merged meshes; meshes
 * with morph targets (flags, fire) are left as they are. Skinned critter body
 * parts are merged per material when they share skeleton and bind pose.
 * Materials that differ only in color are unified first (vertex colors).
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { animatedNodes, loadModel, loadModelOverrides, placeNormalized } from './model_loader.js';
import { atlasSkinnedMaterials } from './atlas.js';
import { isModularBase } from './base_assembly.js';
import { trimObjectPlates } from './plates.js';
import { modelUrl } from './model_rules.js';

export class ModelCache {
  /**
   * @param {{quality?:'hi'|'low', simpleMaterials?:boolean, onProgress?:(loadedBytes:number, totalBytes:number) => void}} [opts]
   *   quality: model detail variant to load (QUALITY.models in world/quality.js: 'hi' desktop, 'low' phones)
   *   simpleMaterials: cheaper materials for weak GPUs, see simplifyMaterials()
   */
  constructor({ quality = 'hi', simpleMaterials = false, onProgress } = {}) {
    this.quality = quality;
    this.simpleMaterials = simpleMaterials;
    /** @type {Map<string, Promise<object>>} */
    this._entries = new Map();
    this._overrides = loadModelOverrides();
    this._onProgress = onProgress;
    /** @type {Map<string, {loaded:number, total:number}>} */
    this._progress = new Map();
  }

  /**
   * Load and prepare a model once (in this cache's quality variant).
   * @param {string} model  logical model path from the catalog, e.g. 'assets/3d/structures/basic_tower.glb'
   * @param {'structure'|'critter'|'building'} kind
   * @param {number} [scaleFactor]  size multiplier from the catalog (`scale_factor`)
   * @param {{width:number, depth:number}|null} [fit]  buildings: the footprint box the model is fitted into
   */
  get(model, kind, scaleFactor = 1, fit = null) {
    if (!this._entries.has(model)) {
      this._entries.set(model, this._load(model, kind, scaleFactor, fit));
    }
    return this._entries.get(model);
  }

  async _load(model, kind, scaleFactor, fit) {
    const overrides = await this._overrides;
    const fixed = overrides[model] || {};
    // Server-side size of the item (era-based) on top of the per-model tuning.
    const sized = scaleFactor === 1 ? fixed : { ...fixed, scale: (fixed.scale ?? 1) * scaleFactor };
    const override = fit ? { ...sized, fit } : sized;
    const url = modelUrl(model, this.quality);
    const loaded = await loadModel(url, kind, {
      override,
      onProgress: (bytes, total) => this._reportProgress(url, bytes, total),
    });
    if (fit?.grid && !isModularBase(loaded.scene)) trimObjectPlates(loaded.scene, fit.footprint);
    if (this.simpleMaterials) simplifyMaterials(loaded.scene);
    if (kind === 'critter') atlasSkinnedMaterials(loaded.scene);
    unifyColorMaterials(loaded.scene);
    mergeByAnimatedGroup(loaded.scene, loaded.animations);
    if (kind === 'critter') mergeSkinnedByMaterial(loaded.scene);
    return { ...loaded, kind, override, model };
  }

  _reportProgress(url, loaded, total) {
    this._progress.set(url, { loaded, total });
    let sumLoaded = 0;
    let sumTotal = 0;
    for (const p of this._progress.values()) {
      sumLoaded += p.loaded;
      sumTotal += p.total;
    }
    this._onProgress?.(sumLoaded, sumTotal);
  }

  /**
   * Create a placed instance of a prepared model.
   * @param {object} entry  from get()
   * @param {object} [transform]  normalization to place it with (default: its own)
   * @returns {{object:THREE.Object3D, root:THREE.Object3D, mixer:THREE.AnimationMixer|null,
   *   actions:Object<string, THREE.AnimationAction>}}
   */
  instantiate(entry, transform = entry.transform) {
    // Skinned parts (tower weapons, critters) need SkeletonUtils.clone: Object3D.clone() leaves the copy bound to the
    // cached original's bones, so the mesh is drawn untransformed at the world origin instead of on the tower.
    const cloned = cloneSkinned(entry.scene);
    const root = entry.kind === 'critter' ? shareSkeletons(cloned) : cloned;
    const object = placeNormalized(root, transform);
    let mixer = null;
    const actions = {};
    if (entry.animations.length) {
      mixer = new THREE.AnimationMixer(root);
      for (const clip of entry.animations) actions[clip.name] = mixer.clipAction(clip);
    }
    return { object, root, mixer, actions };
  }
}

/**
 * Cheaper materials for weak GPUs (the mobile quality profile): a physical material becomes a standard one
 * (the glTF specular extension is not worth its shader), and the normal, ambient-occlusion and emissive maps are
 * dropped — a dropped map is never uploaded, which saves GPU memory and texture reads. Transparent materials
 * (flags, fire, smoke) keep every map: their look sits in the emissive map. Where an emissive map goes, the
 * emissive color goes with it (without the map it would light the whole mesh). Materials stay shared: one
 * simplified material per original, so the later merges still find equal materials.
 * @param {THREE.Object3D} root
 */
export function simplifyMaterials(root) {
  const done = new Map();
  const simple = (m) => {
    if (!done.has(m)) {
      let out = m;
      if (m.isMeshPhysicalMaterial) {
        out = new THREE.MeshStandardMaterial();
        out.copy(m);
      }
      if (!m.transparent) {
        out.normalMap = null;
        out.aoMap = null;
        if (out.emissiveMap) {
          out.emissiveMap = null;
          out.emissive.setHex(0x000000);
        }
      }
      done.set(m, out);
    }
    return done.get(m);
  };
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.material = Array.isArray(o.material) ? o.material.map(simple) : simple(o.material);
  });
}

const MATERIAL_TEXTURES = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap'];

/** Everything about a material except its base color (materials equal here can share one). */
function materialSignature(m) {
  return JSON.stringify([
    m.type, ...MATERIAL_TEXTURES.map((k) => m[k]?.uuid ?? null), m.transparent, m.opacity, m.alphaTest, m.side,
    m.roughness, m.metalness, m.emissive?.getHex(), m.emissiveIntensity, m.vertexColors, m.flatShading, m.wireframe,
    m.depthWrite, m.blending, Object.keys(m.defines || {}).join(),
  ]);
}

/**
 * Merge materials that differ only in their base color: the color moves into a
 * vertex color attribute (multiplied in the shader exactly like the material
 * color), so the meshes share one material and later merges combine them.
 * Many critter models use one material per color swatch (WARRIOR: 30 → 7).
 * @param {THREE.Object3D} root
 */
export function unifyColorMaterials(root) {
  const groups = new Map();
  root.traverse((o) => {
    if (!o.isMesh || Array.isArray(o.material)) return;
    const key = materialSignature(o.material);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  });
  const colored = new Map(); // geometry → material it was colored for
  for (const meshes of groups.values()) {
    if (new Set(meshes.map((m) => m.material)).size < 2) continue;
    const shared = meshes[0].material.clone();
    shared.color.set(0xffffff);
    shared.vertexColors = true;
    for (const mesh of meshes) {
      let geometry = mesh.geometry;
      if (colored.has(geometry) && colored.get(geometry) !== mesh.material) geometry = geometry.clone();
      colored.set(geometry, mesh.material);
      const { r, g, b } = mesh.material.color;
      const count = geometry.attributes.position.count;
      const existing = mesh.material.vertexColors ? geometry.attributes.color : null;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = r * (existing ? existing.getX(i) : 1);
        colors[i * 3 + 1] = g * (existing ? existing.getY(i) : 1);
        colors[i * 3 + 2] = b * (existing ? existing.getZ(i) : 1);
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      mesh.geometry = geometry;
      mesh.material = shared;
    }
  }
}

/**
 * Let skinned meshes with the same bones use one Skeleton (a clone gives every
 * mesh its own): one bone texture and one skinning update per critter instead
 * of one per body part.
 * @param {THREE.Object3D} root  a freshly cloned critter (skeletons not uploaded yet)
 */
export function shareSkeletons(root) {
  const shared = new Map();
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const key = o.skeleton.bones.map((b) => b.uuid).join(',') + '|'
      + o.skeleton.boneInverses.map((m) => m.elements.join(',')).join(';');
    const skeleton = shared.get(key);
    if (!skeleton) shared.set(key, o.skeleton);
    else if (skeleton !== o.skeleton) o.bind(skeleton, o.bindMatrix);
  });
  return root;
}

/**
 * Merge skinned meshes that share bind matrix and material — one draw call per material instead
 * of one per body part. Meshes of different skeletons (rider and horse, draft animal and cart) are merged onto
 * one combined skeleton (the union of their bones), as long as no bone has two different bind poses; otherwise
 * only meshes of the same skeleton are merged. Meshes that differ in any other way stay separate.
 * @param {THREE.Object3D} root
 */
export function mergeSkinnedByMaterial(root) {
  root.updateMatrixWorld(true);
  const skinned = [];
  root.traverse((o) => {
    if (o.isSkinnedMesh && !Object.keys(o.geometry.morphAttributes).length) skinned.push(o);
  });
  for (const mesh of skinned) widenSkinIndex(mesh.geometry);
  const buckets = new Map();
  for (const mesh of skinned) {
    // The mesh's own world matrix is no part of the key: an attached skinned mesh applies its inverse before it
    // applies itself, so vertex positions do not depend on it (only the bind matrix counts).
    const key = [mesh.bindMode, mesh.bindMatrix.elements.join(','), mesh.material.uuid,
      layoutSignature(mesh.geometry)].join('|');
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(mesh);
  }
  for (const meshes of buckets.values()) {
    const union = combineSkeletons(meshes);
    if (union) mergeSkinnedMeshes(meshes, union);
    else {
      // Conflicting bind poses: merge per skeleton only.
      const perSkeleton = new Map();
      for (const mesh of meshes) {
        const key = skeletonKey(mesh.skeleton);
        if (!perSkeleton.has(key)) perSkeleton.set(key, []);
        perSkeleton.get(key).push(mesh);
      }
      for (const group of perSkeleton.values()) mergeSkinnedMeshes(group, combineSkeletons(group));
    }
  }
}

function skeletonKey(skeleton) {
  return skeleton.bones.map((b) => b.uuid).join(',') + '|' + skeleton.boneInverses.map((m) => m.elements.join(',')).join(';');
}

/** Bone indices as 16 bit, whatever the file used, so geometries of different skeletons share one layout. */
function widenSkinIndex(geometry) {
  const index = geometry.attributes.skinIndex;
  if (!index || index.array instanceof Uint16Array) return;
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(Uint16Array.from(index.array), index.itemSize));
}

/**
 * One skeleton holding the bones of all meshes' skeletons.
 * @returns {{skeleton:THREE.Skeleton, remaps:number[][]}|null}  remaps[i][k] = index in the union of bone k of mesh
 *   i; null when a bone has different inverse bind matrices in two skeletons
 */
function combineSkeletons(meshes) {
  const bones = [];
  const inverses = [];
  const index = new Map();
  const remaps = [];
  for (const mesh of meshes) {
    const { bones: own, boneInverses } = mesh.skeleton;
    const remap = [];
    for (let k = 0; k < own.length; k++) {
      if (!index.has(own[k])) {
        index.set(own[k], bones.length);
        bones.push(own[k]);
        inverses.push(boneInverses[k]);
      } else if (!inverses[index.get(own[k])].equals(boneInverses[k])) return null;
      remap.push(index.get(own[k]));
    }
    remaps.push(remap);
  }
  const single = new Set(meshes.map((m) => m.skeleton)).size === 1;
  return { skeleton: single ? meshes[0].skeleton : new THREE.Skeleton(bones, inverses), remaps };
}

function mergeSkinnedMeshes(meshes, { skeleton, remaps }) {
  if (meshes.length < 2) return;
  const geometries = meshes.map((mesh, i) => {
    if (mesh.skeleton === skeleton) return mesh.geometry;
    const geometry = mesh.geometry.clone();
    const own = geometry.attributes.skinIndex;
    const mapped = new Uint16Array(own.count * own.itemSize);
    for (let k = 0; k < mapped.length; k++) mapped[k] = remaps[i][own.array[k]];
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(mapped, own.itemSize));
    return geometry;
  });
  const merged = mergeGeometries(geometries, false);
  geometries.forEach((g, i) => { if (g !== meshes[i].geometry) g.dispose(); });
  if (!merged) return;
  const [first] = meshes;
  const mesh = new THREE.SkinnedMesh(merged, first.material);
  mesh.name = first.name;
  mesh.position.copy(first.position);
  mesh.quaternion.copy(first.quaternion);
  mesh.scale.copy(first.scale);
  mesh.castShadow = first.castShadow;
  mesh.receiveShadow = first.receiveShadow;
  mesh.frustumCulled = false;
  first.parent.add(mesh);
  mesh.updateMatrixWorld(true);
  mesh.bind(skeleton, first.bindMatrix);
  for (const m of meshes) {
    m.parent.remove(m);
    m.geometry.dispose();
  }
}

/** Signature of a geometry's attribute layout; only equal layouts can be merged. */
function layoutSignature(geometry) {
  const attrs = Object.entries(geometry.attributes)
    .map(([name, a]) => `${name}:${a.array.constructor.name}:${a.itemSize}:${a.normalized}`)
    .sort()
    .join('|');
  return `${attrs}#${geometry.index ? 'i' : 'n'}`;
}

/**
 * Merge a model's meshes per (animated group, material, attribute layout) in place.
 * @param {THREE.Object3D} root
 * @param {THREE.AnimationClip[]} animations
 */
export function mergeByAnimatedGroup(root, animations) {
  root.updateMatrixWorld(true);
  const animated = animatedNodes(root, animations);
  // Modular era bases (scene/base_assembly.js): the module roots (part_core, part_wall_cc ...) are assembled per
  // placement, so nothing may be merged across them.
  const groupOf = (obj) => {
    for (let o = obj; o && o !== root; o = o.parent) if (animated.has(o) || /part_[a-z]+(_[cf]{2})?$/.test(o.name)) return o;
    return root;
  };

  // Morph-target meshes (waving flags, flickering fire) are animated through their
  // own morphTargetInfluences and must stay untouched; so must skinned meshes.
  const meshes = [];
  root.traverse((o) => {
    if (o.isMesh && !o.isSkinnedMesh && !Object.keys(o.geometry.morphAttributes).length) meshes.push(o);
  });

  // 1. Bake every mesh into the space of its group and bucket it.
  const buckets = new Map();
  const relative = new THREE.Matrix4();
  for (const mesh of meshes) {
    const group = groupOf(mesh);
    relative.copy(group.matrixWorld).invert().multiply(mesh.matrixWorld);
    const geometry = mesh.geometry.clone().applyMatrix4(relative);
    const key = `${group.uuid}/${mesh.material.uuid}/${layoutSignature(geometry)}`;
    if (!buckets.has(key)) buckets.set(key, { group, material: mesh.material, geometries: [] });
    buckets.get(key).geometries.push(geometry);
  }

  // 2. Replace mesh nodes by plain nodes (names/transforms kept for the clips).
  const replaced = new Map();
  for (const mesh of meshes) {
    const node = new THREE.Object3D();
    node.name = mesh.name;
    node.position.copy(mesh.position);
    node.quaternion.copy(mesh.quaternion);
    node.scale.copy(mesh.scale);
    while (mesh.children.length) node.add(mesh.children[0]);
    const parent = mesh.parent;
    parent.children[parent.children.indexOf(mesh)] = node;
    node.parent = parent;
    mesh.parent = null;
    mesh.geometry.dispose();
    replaced.set(mesh, node);
  }

  // 3. Attach one merged mesh per bucket to its group.
  for (const { group, material, geometries } of buckets.values()) {
    const merged = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries, false);
    if (!merged) {
      console.warn('[models] could not merge a mesh group; keeping parts separate');
    }
    const target = replaced.get(group) || group;
    for (const geometry of merged ? [merged] : geometries) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      target.add(mesh);
    }
    if (merged && geometries.length > 1) geometries.forEach((g) => g.dispose());
  }
  root.updateMatrixWorld(true);
}
