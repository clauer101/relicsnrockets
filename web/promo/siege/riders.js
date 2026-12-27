/** Relief force: Borin Stonehelm and his torch riders, a wedge that follows the track down to the shore. */

import * as THREE from 'three';
import { aimBone } from './crowd.js';
import { instance } from './models.js';
import { CHARGE, groundNormal, groundY } from './terrain.js';
import { clamp, rng } from './util.js';

export const LENGTH = CHARGE.getLength();
const UP = new THREE.Vector3(0, 1, 0);

/** Left arm lifts a torch, in the space of the model (it faces +z, its left is +x). */
export const torchArm = (bones) => {
  aimBone(bones, 'upperarml', 'lowerarml', [0.85, 0.35, 0.35]);
  aimBone(bones, 'lowerarml', 'wristl', [0.35, 1, 0.3]);
};

const HORSE_BONE = /^(Front|Back)(Leg|UpLeg|LowLeg|Foot)[LR]|^(Body|Back|Shoulders|Neck|Head|Tail\d)(_end)?$/;

/**
 * The horse of a rider model on its four feet: the bones of the horse in the bind pose of its skeleton.
 * Returns [[bone, position, quaternion], ...]; the rider's bones are left out.
 */
export function standingHorse(root) {
  const { skeleton } = root.getObjectByName('MountBody');
  const bind = new Map(skeleton.bones.map((b, i) => [b, skeleton.boneInverses[i].clone().invert()]));
  const list = [];
  for (const [bone, world] of bind) {
    if (!HORSE_BONE.test(bone.name) || !bind.has(bone.parent)) continue;
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    bind.get(bone.parent).clone().invert().multiply(world).decompose(position, quaternion, new THREE.Vector3());
    list.push([bone, position, quaternion]);
  }
  return list;
}

/** Waiting rider: the horse stands, the left arm holds up the torch. */
export const waiting = (bones, root) => {
  for (const [bone, p, q] of standingHorse(root)) { bone.position.copy(p); bone.quaternion.copy(q); }
  root.updateMatrixWorld(true);
  torchArm(bones);
};

/** Place on the track: distance `s` from its start, `l` to the right of it. */
export function onTrack(s, l) {
  const u = clamp(s / LENGTH);
  const p = CHARGE.getPointAt(u);
  const d = CHARGE.getTangentAt(u);
  if (s > LENGTH) p.addScaledVector(d, s - LENGTH);
  if (s < 0) p.addScaledVector(d, s);
  p.x += -d.z * l;
  p.z += d.x * l;
  p.y = groundY(p.x, p.z);
  return { p, d };
}

/** Matrix of a figure standing on the land and looking along `d`. */
export function stand(p, d, scale = 1, lean = 0.85) {
  const n = groundNormal(p.x, p.z, 1.6).lerp(UP, 1 - lean).normalize();
  const f = d.clone().addScaledVector(n, -d.dot(n)).normalize();
  const r = new THREE.Vector3().crossVectors(n, f);
  return new THREE.Matrix4().makeBasis(r, n, f).scale(new THREE.Vector3(scale, scale, scale)).setPosition(p);
}

/** Formation: riders in a loose wedge behind the leader. {lag, side, seed, kind, tint} */
export function wedge(count, seed = 5) {
  const rand = rng(seed);
  const list = [];
  for (let row = 1; list.length < count; row++) {
    const n = Math.min(3 + row, 9);
    for (let i = 0; i < n && list.length < count; i++) {
      const u = n === 1 ? 0 : (i / (n - 1)) * 2 - 1;
      const side = u * Math.min(15, 3.2 + row * 1.9) + rand.range(-0.7, 0.7);
      list.push({
        lag: row * 5.6 + Math.abs(u) * 4.5 + rand.range(-1.3, 1.3), side, seed: rand(),
        kind: rand() < 0.62 ? 'knightRide' : 'scoutRide',
        tint: new THREE.Color().setHSL(rand.pick([0.03, 0.06, 0.09, 0.62]), rand.range(0.1, 0.4), rand.range(0.62, 0.95)),
      });
    }
  }
  return list;
}

/**
 * Borin in the saddle of a galloping horse: horse and gait of horseman_fast, its rider hidden; Borin takes over the
 * rider's seat bone by bone. pose(t, mode): mode 'horn' or 'charge'.
 */
export async function buildBorin(scene) {
  const horse = await instance('critters/horseman_fast');
  const borin = await instance('critters/ruler_borin');
  const mixer = new THREE.AnimationMixer(horse.root);
  mixer.clipAction(horse.animations[0]).play();
  horse.root.traverse((o) => {
    if (!o.isMesh) return;
    if (o.name !== 'MountBody') o.visible = false;
    else { o.material = o.material.clone(); o.material.color.set(0x5b4c4a); }
  });
  const from = horse.root.getObjectByName('Rig');
  const to = borin.root.getObjectByName('Rig');
  const bones = new Map();
  to.traverse((b) => { if (b.isBone) bones.set(b.name, b); });
  const pairs = [];
  from.traverse((b) => { const t = bones.get(b.name === 'root_1' ? 'root' : b.name); if (b.isBone && t) pairs.push([b, t, t.position.clone()]); });
  const root = new THREE.Group();
  root.add(horse.root, borin.root);
  borin.root.matrixAutoUpdate = false;
  to.matrixAutoUpdate = false;
  to.matrix.identity();

  // signal horn: curved bone with two gold bands
  const horn = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3([[0, 0, 0], [0, -0.12, 0.45], [0, -0.05, 0.9], [0, 0.28, 1.25]].map((p) => new THREE.Vector3(...p)));
  const seg = 22;
  const tube = new THREE.TubeGeometry(curve, seg, 1, 12);
  const P = tube.attributes.position;
  for (let i = 0; i <= seg; i++) {
    const c = curve.getPointAt(i / seg);
    const r = 0.05 + 0.2 * (i / seg) ** 1.5;
    for (let j = 0; j <= 12; j++) { const k = i * 13 + j; P.setXYZ(k, c.x + (P.getX(k) - c.x) * r, c.y + (P.getY(k) - c.y) * r, c.z + (P.getZ(k) - c.z) * r); }
  }
  tube.computeVertexNormals();
  horn.add(new THREE.Mesh(tube, new THREE.MeshStandardMaterial({ color: 0xd8c6a0, roughness: 0.45, side: THREE.DoubleSide })));
  const gold = new THREE.MeshStandardMaterial({ color: 0xf0b030, roughness: 0.3, metalness: 0.7 });
  for (const u of [0.42, 0.97]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.06 + 0.2 * u ** 1.5, 0.035, 8, 20), gold);
    ring.position.copy(curve.getPointAt(u));
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), curve.getTangentAt(u));
    horn.add(ring);
  }
  horn.traverse((o) => { o.castShadow = true; });
  horn.scale.setScalar(0.72);
  root.add(horn);
  scene.add(root);
  const duration = horse.animations[0].duration;
  const standing = standingHorse(horse.root);
  let moved = null; // gallop values that the standing pose replaced: the mixer only writes what changed
  const m = new THREE.Matrix4();
  return {
    root, horn, bones,
    /** Set the figure; returns world positions {hand: left hand, head, mace: right hand}. */
    pose(t, mode, matrix, still = false) {
      root.matrixAutoUpdate = false;
      root.matrix.copy(matrix);
      root.updateMatrixWorld(true);
      if (moved) moved.forEach(([b, p, q]) => { b.position.copy(p); b.quaternion.copy(q); });
      moved = null;
      mixer.setTime(still ? 0.1 : ((t % duration) + duration) % duration);
      if (still) {
        moved = standing.map(([b]) => [b, b.position.clone(), b.quaternion.clone()]);
        for (const [b, p, q] of standing) { b.position.copy(p); b.quaternion.copy(q); }
        horse.root.getObjectByName('Neck').rotateX(0.05 * Math.sin(t * 2.4));
      }
      horse.root.updateMatrixWorld(true);
      m.copy(root.matrixWorld).invert().multiply(from.matrixWorld);
      borin.root.matrix.copy(m);
      for (const [a, b, rest] of pairs) {
        b.quaternion.copy(a.quaternion);
        b.position.copy(b.name === 'hips' || b.name === 'root' ? a.position : rest);
      }
      root.updateMatrixWorld(true);
      const dir = (x, y, z) => new THREE.Vector3(x, y, z).transformDirection(root.matrixWorld).toArray();
      if (mode === 'horn') {
        aimBone(bones, 'upperarml', 'lowerarml', dir(0.75, 0.0, 0.75));
        aimBone(bones, 'lowerarml', 'wristl', dir(-0.75, 0.6, 0.45));
        aimBone(bones, 'upperarmr', 'lowerarmr', dir(-0.85, -0.6, 0.1));
        aimBone(bones, 'lowerarmr', 'wristr', dir(-0.7, -0.5, 0.5));
      } else {
        aimBone(bones, 'upperarml', 'lowerarml', dir(0.85, 0.35, 0.35));
        aimBone(bones, 'lowerarml', 'wristl', dir(0.35, 1, 0.3));
        aimBone(bones, 'upperarmr', 'lowerarmr', dir(-0.75, 0.55, 0.45));
        aimBone(bones, 'lowerarmr', 'wristr', dir(-0.2, 0.9, 0.5));
      }
      root.updateMatrixWorld(true);
      horn.visible = mode === 'horn';
      const world = (n) => bones.get(n).getWorldPosition(new THREE.Vector3());
      const head = world('head');
      if (horn.visible) {
        // mouthpiece at the lips, bell forward and up
        const lips = root.worldToLocal(head.clone()).add(new THREE.Vector3(-0.1, 0.24, 0.6));
        horn.position.copy(lips);
        horn.rotation.set(-0.42, -0.95, 0);
      }
      return { hand: world('handslotl'), head, mace: world('handslotr') };
    },
  };
}
