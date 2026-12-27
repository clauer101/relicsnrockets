/**
 * Model access for the siege video: characters with extra moves, a mounted Borin, pose baking.
 *
 * The critters share one skeleton (KayKit "Rig_Medium"), so clips of the animation library drive them directly.
 */

import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { loadGltf } from '/js/world/scene/gltf_loader.js';

const _models = new Map();
const _libs = new Map();

/** Load a GLB of assets/3d_high ("critters/knight") or an absolute URL; cached. */
export function model(name) {
  if (!_models.has(name)) _models.set(name, loadGltf(name.startsWith('/') ? name : `/assets/3d_high/${name}.glb`));
  return _models.get(name);
}

/** Clip of the animation library: move('CombatMelee', 'Melee_1H_Attack_Chop'). */
export async function move(lib, clip) {
  if (!_libs.has(lib)) _libs.set(lib, loadGltf(`/moves/Rig_Medium_${lib}.glb`));
  const found = (await _libs.get(lib)).animations.find((a) => a.name === clip);
  if (!found) throw new Error(`no clip ${clip} in ${lib}`);
  return found;
}

/** Library clip without the tracks that would drag the figure away or fight the model's own proportions. */
export function forCritter(clip) {
  const tracks = clip.tracks.filter((t) => {
    const [bone, prop] = [t.name.slice(0, t.name.lastIndexOf('.')), t.name.slice(t.name.lastIndexOf('.') + 1)];
    return prop === 'quaternion' || (prop === 'position' && bone === 'hips');
  });
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

/** Independent copy of a skinned or rigid model. */
export async function instance(name) {
  const g = await model(name);
  const root = cloneSkinned(g.scene);
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
  return { root, animations: g.animations };
}

/**
 * Borin Stonehelm in the saddle: the horse of horseman_slow, its rider hidden, Borin's skeleton following the
 * rider's pose bone by bone. Returns {root, pose(t, o)}; pose() sets horse and rider for a time in seconds.
 */
export async function mountedBorin() {
  const horse = await instance('critters/horseman_slow');
  const borin = await instance('critters/ruler_borin');
  const mixer = new THREE.AnimationMixer(horse.root);
  const clip = horse.animations[0];
  mixer.clipAction(clip).play();
  const riderMesh = [];
  horse.root.traverse((o) => { if (o.isSkinnedMesh && o.name !== 'MountBody') riderMesh.push(o); });
  for (const m of riderMesh) m.visible = false;
  const riderRig = horse.root.getObjectByName('Rig');
  const borinRig = borin.root.getObjectByName('Rig');
  const bones = new Map();
  borinRig.traverse((b) => { if (b.isBone) bones.set(b.name, b); });
  const pairs = [];
  riderRig.traverse((b) => { const t = bones.get(b.name === 'root_1' ? 'root' : b.name); if (b.isBone && t) pairs.push([b, t]); });
  const root = new THREE.Group();
  root.add(horse.root, borin.root);
  const m = new THREE.Matrix4();
  const rest = new Map(pairs.map(([, t]) => [t, t.position.clone()]));
  return {
    root, bones, duration: clip.duration,
    pose(t, tweak = null) {
      mixer.setTime(((t % clip.duration) + clip.duration) % clip.duration);
      horse.root.updateMatrixWorld(true);
      // Borin's rig takes the place of the rider's rig (in the space of the common root)
      m.copy(root.matrixWorld).invert().multiply(riderRig.matrixWorld);
      borin.root.matrixAutoUpdate = false;
      borinRig.matrixAutoUpdate = false;
      borin.root.matrix.copy(m);
      borinRig.matrix.identity();
      for (const [from, to] of pairs) {
        to.quaternion.copy(from.quaternion);
        if (to.name === 'hips' || to.name === 'root') to.position.copy(from.position); else to.position.copy(rest.get(to));
      }
      if (tweak) tweak(bones);
      root.updateMatrixWorld(true);
    },
  };
}
