/**
 * Crowds of animated critters: every move is baked into a row of still poses once, then each figure of a frame is
 * one instance of the pose that fits its time. Hundreds of figures cost a few draw calls per pose.
 */

import * as THREE from 'three';
import { forCritter, instance, model, move } from './models.js';

/** Turn `bone` so that its `child` lies in direction `dir` (space of the model root). */
export function aimBone(bones, bone, child, dir) {
  const b = bones.get(bone);
  const c = bones.get(child);
  b.updateWorldMatrix(true, true);
  const from = c.getWorldPosition(new THREE.Vector3()).sub(b.getWorldPosition(new THREE.Vector3())).normalize();
  const turn = new THREE.Quaternion().setFromUnitVectors(from, new THREE.Vector3(...dir).normalize());
  const world = turn.multiply(b.getWorldQuaternion(new THREE.Quaternion()));
  b.quaternion.copy(b.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(world));
  b.updateWorldMatrix(false, true);
}

/** Skinned mesh in its present pose as a plain geometry (space of the scene root). */
export function freeze(mesh) {
  const src = mesh.geometry;
  const g = new THREE.BufferGeometry();
  for (const name of ['uv', 'uv1', 'color']) if (src.attributes[name]) g.setAttribute(name, src.attributes[name]);
  if (src.index) g.setIndex(src.index);
  for (const gr of src.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
  const P = src.attributes.position;
  const N = src.attributes.normal;
  const pos = new Float32Array(P.count * 3);
  const nor = new Float32Array(P.count * 3);
  const mats = [];
  if (mesh.isSkinnedMesh) {
    const pre = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse);
    mesh.skeleton.bones.forEach((b, i) => {
      mats.push(new THREE.Matrix4().copy(pre).multiply(b.matrixWorld).multiply(mesh.skeleton.boneInverses[i]).multiply(mesh.bindMatrix).elements);
    });
  } else mats.push(mesh.matrixWorld.elements);
  const SI = src.attributes.skinIndex;
  const SW = src.attributes.skinWeight;
  const m = new Float32Array(16);
  for (let i = 0; i < P.count; i++) {
    let e = mats[0];
    if (mesh.isSkinnedMesh) {
      m.fill(0);
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const w = SW.getComponent(i, k);
        if (!w) continue;
        sum += w;
        const b = mats[SI.getComponent(i, k)];
        for (let q = 0; q < 16; q++) m[q] += b[q] * w;
      }
      if (sum) for (let q = 0; q < 16; q++) m[q] /= sum;
      e = m;
    }
    const x = P.getX(i);
    const y = P.getY(i);
    const z = P.getZ(i);
    pos[i * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
    pos[i * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    pos[i * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    const nx = N.getX(i);
    const ny = N.getY(i);
    const nz = N.getZ(i);
    const a = e[0] * nx + e[4] * ny + e[8] * nz;
    const b = e[1] * nx + e[5] * ny + e[9] * nz;
    const c = e[2] * nx + e[6] * ny + e[10] * nz;
    const l = Math.hypot(a, b, c) || 1;
    nor[i * 3] = a / l;
    nor[i * 3 + 1] = b / l;
    nor[i * 3 + 2] = c / l;
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}

export class Crowd {
  constructor(scene) {
    this.scene = scene;
    /** @type {Map<string, object>} */
    this.types = new Map();
  }

  /**
   * Bake a move. o: {from: model name, clip: [library, clip] | model name whose own clip is used | null = own clip,
   * poses, once: play once and hold, tweak(bones, root), marks: bone names whose positions are kept, hide(mesh)}
   */
  async bake(key, { from, clip = null, poses = 36, once = false, tweak = null, marks = [], hide = null }) {
    const it = await instance(from);
    let c = it.animations[0];
    if (Array.isArray(clip)) c = forCritter(await move(clip[0], clip[1]));
    else if (clip) {
      const own = (await model(clip)).animations[0];
      c = new THREE.AnimationClip('borrowed', own.duration, own.tracks.filter((t) => t.name.endsWith('.quaternion')));
    }
    const mixer = new THREE.AnimationMixer(it.root);
    const action = mixer.clipAction(c);
    if (once) { action.setLoop(THREE.LoopOnce); action.clampWhenFinished = true; }
    action.play();
    const bones = new Map();
    const meshes = [];
    it.root.traverse((o) => {
      if (o.isBone) bones.set(o.name, o);
      if (o.isMesh && !(hide && hide(o))) meshes.push(o);
    });
    const type = { duration: c.duration, poses, once, parts: meshes.map((m) => ({ material: m.material, frames: [] })), marks: [], buckets: Array.from({ length: poses }, () => []), tints: Array.from({ length: poses }, () => []) };
    for (let p = 0; p < poses; p++) {
      mixer.setTime(once ? (p / (poses - 1)) * c.duration * 0.999 : (p / poses) * c.duration);
      it.root.updateMatrixWorld(true);
      if (tweak) { tweak(bones, it.root); it.root.updateMatrixWorld(true); }
      meshes.forEach((m, i) => type.parts[i].frames.push({ geometry: freeze(m), mesh: null }));
      type.marks.push(Object.fromEntries(marks.map((n) => [n, bones.get(n).getWorldPosition(new THREE.Vector3())])));
    }
    this.types.set(key, type);
  }

  begin() {
    for (const t of this.types.values()) for (let p = 0; p < t.poses; p++) { t.buckets[p].length = 0; t.tints[p].length = 0; }
  }

  poseOf(type, time) {
    const u = time / type.duration;
    if (type.once) return Math.max(0, Math.min(type.poses - 1, Math.round(u * (type.poses - 1))));
    return Math.floor((((u % 1) + 1) % 1) * type.poses) % type.poses;
  }

  /** Add a figure at `matrix` (copied), `time` seconds into its move. Returns the marks of its pose. */
  add(key, time, matrix, tint = null) {
    const type = this.types.get(key);
    const p = this.poseOf(type, time);
    type.buckets[p].push(matrix.clone());
    type.tints[p].push(tint);
    return type.marks[p];
  }

  end() {
    const white = new THREE.Color(1, 1, 1);
    for (const type of this.types.values()) {
      for (let p = 0; p < type.poses; p++) {
        const list = type.buckets[p];
        for (const part of type.parts) {
          const f = part.frames[p];
          if (!list.length) { if (f.mesh) f.mesh.visible = false; continue; }
          if (!f.mesh || f.capacity < list.length) {
            if (f.mesh) { this.scene.remove(f.mesh); f.mesh.dispose(); }
            f.capacity = Math.max(8, Math.ceil(list.length * 1.5));
            f.mesh = new THREE.InstancedMesh(f.geometry, part.material, f.capacity);
            f.mesh.castShadow = f.mesh.receiveShadow = true;
            f.mesh.frustumCulled = false;
            f.mesh.setColorAt(0, white);
            this.scene.add(f.mesh);
          }
          f.mesh.visible = true;
          f.mesh.count = list.length;
          list.forEach((m, i) => { f.mesh.setMatrixAt(i, m); f.mesh.setColorAt(i, type.tints[p][i] || white); });
          f.mesh.instanceMatrix.needsUpdate = true;
          f.mesh.instanceColor.needsUpdate = true;
        }
      }
    }
  }
}
