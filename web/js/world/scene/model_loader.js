/**
 * Load delivered GLB models and prepare them for placement on the hex map.
 *
 * Shared by the 3D world and the model gallery (web/tools/hexmap-3d.html).
 * The bare 'three' specifier resolves via Vite (npm) in the app and via the
 * import map (CDN, same pinned version) in the raw tool pages.
 */

import * as THREE from 'three';
import { isSharedTexture, loadGltf } from './gltf_loader.js';
import { classifyClips, isGroundPlateMaterial, normalizeTransform } from './model_rules.js';

/** Default cap for texture edge length; HD towers ship many 2k textures. */
export const DEFAULT_MAX_TEXTURE_SIZE = 1024;

const TEXTURE_SLOTS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap',
  'specularColorMap', 'specularIntensityMap', 'alphaMap', 'bumpMap',
];

/** Fetch models.json once; failures fall back to "no overrides". */
let _overridesPromise = null;
export function loadModelOverrides(url = '/assets/3d_meta/models.json') {
  if (!_overridesPromise) {
    _overridesPromise = fetch(url)
      .then((r) => (r.ok ? r.json() : { models: {} }))
      .then((j) => j.models || {})
      .catch(() => ({}));
  }
  return _overridesPromise;
}

/**
 * Downscale oversized textures before they are uploaded to the GPU.
 * The files stay untouched; this only bounds GPU memory.
 */
export function capTextureSize(root, maxSize) {
  const done = new Set();
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of materials) {
      for (const slot of TEXTURE_SLOTS) {
        const tex = mat[slot];
        if (!tex || done.has(tex)) continue;
        done.add(tex);
        const img = tex.image;
        const w = img?.width ?? 0;
        const h = img?.height ?? 0;
        if (Math.max(w, h) <= maxSize) continue;
        const k = maxSize / Math.max(w, h);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * k));
        canvas.height = Math.max(1, Math.round(h * k));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        // No img.close(): with THREE.Cache the bitmap is also the cached copy for this URL.
        tex.image = canvas;
        tex.needsUpdate = true;
      }
    }
  });
}

/** Name of the node an animation clip drives (first track), or null. */
/**
 * All nodes the clips animate (every track of every clip).
 * @param {THREE.Object3D} root
 * @param {THREE.AnimationClip[]} animations
 * @returns {Set<THREE.Object3D>}
 */
export function animatedNodes(root, animations) {
  const nodes = new Set();
  for (const clip of animations) {
    for (const track of clip.tracks) {
      const node = root.getObjectByName(track.name.slice(0, track.name.lastIndexOf('.')));
      if (node) nodes.add(node);
    }
  }
  return nodes;
}

export function clipTargetNode(root, clip) {
  const track = clip?.tracks?.[0];
  if (!track) return null;
  const nodeName = track.name.slice(0, track.name.lastIndexOf('.'));
  return root.getObjectByName(nodeName) || null;
}

const _q = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _up = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _pos = new THREE.Vector3();

/**
 * Turn a turret node around the world up axis so its rest-forward (+Z in the
 * node's rest orientation) points at a world position.
 *
 * Works regardless of the node's rest rotation or its parents' transforms,
 * because the yaw is computed and applied in the parent's space.
 *
 * @param {THREE.Object3D} node        Target node of the `*_turret_rotate` clip.
 * @param {THREE.Quaternion} restQuat  node.quaternion captured before any aiming.
 * @param {THREE.Vector3} target       World position to aim at.
 * @param {number} [offset]            Extra yaw in radians (models.json `aim_yaw_offset`).
 */
export function aimAt(node, restQuat, target, offset = 0) {
  const parent = node.parent;
  parent.updateWorldMatrix(true, false);
  const parentInv = parent.getWorldQuaternion(_q).invert();
  _up.set(0, 1, 0).applyQuaternion(parentInv);
  node.getWorldPosition(_pos);
  _dir.subVectors(target, _pos).applyQuaternion(parentInv);
  _dir.addScaledVector(_up, -_dir.dot(_up));
  _fwd.set(0, 0, 1).applyQuaternion(restQuat);
  _fwd.addScaledVector(_up, -_fwd.dot(_up));
  if (_dir.lengthSq() < 1e-8 || _fwd.lengthSq() < 1e-8) return;
  _dir.normalize();
  _fwd.normalize();
  const angle = Math.atan2(_up.dot(_fwd.clone().cross(_dir)), _fwd.dot(_dir)) + offset;
  _qYaw.setFromAxisAngle(_up, angle);
  node.quaternion.copy(_qYaw).multiply(restQuat);
}

/** Free GPU resources of a model scene (geometries, materials, private textures; shared ones live on). */
export function disposeModel(root) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.geometry?.dispose();
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of materials) {
      for (const slot of TEXTURE_SLOTS) {
        if (mat[slot] && !isSharedTexture(mat[slot])) mat[slot].dispose();
      }
      mat.dispose();
    }
  });
}

/**
 * Load a GLB and compute everything needed to place it.
 *
 * @param {string} url  Absolute URL, e.g. '/assets/3d/structures/basic_tower.glb'.
 * @param {'structure'|'critter'} kind
 * @param {object} [opts]
 * @param {object} [opts.override]  models.json entry.
 * @param {number} [opts.maxTextureSize]
 * @param {(loaded:number, total:number) => void} [opts.onProgress]  Bytes.
 * @returns {Promise<{scene:THREE.Group, animations:THREE.AnimationClip[],
 *   clips:object, transform:object, rawBox:{min:number[], max:number[]}, bytes:number}>}
 */
const FIRE_FX = /flame_fx|arc_fx|_spark$/;

/** Fire/spark meshes glow additively, smoke is plain alpha; none cast shadows (docs/web_integration_fire.md §3). */
function prepareFx(mesh) {
  const mats = [mesh.material].flat();
  if (mats.some((m) => FIRE_FX.test(m.name))) {
    mesh.castShadow = mesh.receiveShadow = false;
    for (const m of mats) {
      m.depthWrite = false;
      m.blending = THREE.AdditiveBlending;
      m.toneMapped = false;
      m.emissiveIntensity = Math.min(m.emissiveIntensity, 1.4);
      m.color.multiplyScalar(0.5);
    }
  } else if (mats.some((m) => /smoke_fx/.test(m.name))) {
    mesh.castShadow = mesh.receiveShadow = false;
    for (const m of mats) m.depthWrite = false;
  } else {
    return;
  }
  mesh.frustumCulled = false; // morph meshes are culled wrongly otherwise
}

/** Flipbook weights (always exactly one frame on) switch hard instead of cross-fading. */
function hardSwitchFlipbooks(animations) {
  for (const clip of animations) {
    for (const track of clip.tracks) {
      if (track.name.endsWith('.morphTargetInfluences') && track.values.every((v) => v === 0 || v === 1)) {
        track.setInterpolation(THREE.InterpolateDiscrete);
      }
    }
  }
}

export async function loadModel(url, kind, opts = {}) {
  const { override = {}, maxTextureSize = DEFAULT_MAX_TEXTURE_SIZE, onProgress } = opts;
  let bytes = 0;
  const gltf = await loadGltf(url, (e) => {
    bytes = e.total || e.loaded;
    onProgress?.(e.loaded, e.total || e.loaded);
  });
  const scene = gltf.scene;
  capTextureSize(scene, maxTextureSize);
  scene.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (obj.isSkinnedMesh) obj.frustumCulled = false;
      prepareFx(obj);
    }
  });
  hardSwitchFlipbooks(gltf.animations);
  scene.updateMatrixWorld(true);
  if (kind === 'building' && !BUILDING_GROUND_PLATES) removeGroundPlates(scene);
  // The fit measures the building only. The ground plate reaches over the neighbour tiles, so it would shrink the
  // building; it stays in the scene and gets the same transform.
  const box = new THREE.Box3();
  scene.traverse((obj) => { if (obj.isMesh && !isGroundPlate(obj)) box.expandByObject(obj, true); });
  if (box.isEmpty()) box.setFromObject(scene, true);
  const rawBox = { min: box.min.toArray(), max: box.max.toArray() };
  return {
    scene,
    animations: gltf.animations,
    clips: classifyClips(kind, gltf.animations.map((a) => a.name), override.clips),
    transform: normalizeTransform(kind, rawBox, override),
    rawBox,
    bytes,
  };
}

/**
 * Ground plates of buildings and walls are not drawn: they are the large brown ground of the model, which runs
 * beyond the footprint. Detected by the node name (ends in `ground`, e.g. `base_camp.ground`; three.js drops the dots,
 * so `base_campground`, duplicates `_N`) or by the material name (`M_<model>_ground_<era>`).
 */
/** Draw the ground plates of buildings and walls again (off: they are removed at load). */
export const BUILDING_GROUND_PLATES = true;
const GROUND_NODE = /ground(_\d+)?$/i;
function isGroundPlate(mesh) {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  if (mats.some((m) => m && isGroundPlateMaterial(m.name))) return true;
  for (let o = mesh; o; o = o.parent) if (GROUND_NODE.test(o.name || '')) return true;
  return false;
}

/** Remove the ground plate meshes from a building model scene (before it is cloned or measured). */
function removeGroundPlates(scene) {
  const plates = [];
  scene.traverse((obj) => { if (obj.isMesh && isGroundPlate(obj)) plates.push(obj); });
  for (const mesh of plates) mesh.removeFromParent();
}

/**
 * Wrap a (cloned) model scene in a group that applies the normalization, so the
 * returned group's origin sits on the tile surface at the hex center.
 */
export function placeNormalized(modelScene, transform) {
  const inner = new THREE.Group();
  inner.add(modelScene);
  inner.scale.setScalar(transform.scale);
  inner.position.fromArray(transform.offset);
  // Yaw correction rotates around the centered model, not the original pivot.
  const facing = new THREE.Group();
  facing.rotation.y = transform.yaw;
  facing.add(inner);
  const outer = new THREE.Group();
  outer.add(facing);
  return outer;
}
