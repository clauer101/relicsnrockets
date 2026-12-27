/** The besiegers' machines: four catapults, two field ballistas, the covered ram and a siege tower on a raft; camp. */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { instance } from './models.js';
import { groundY } from './terrain.js';
import { TAU, rng } from './util.js';

const NO_FX = /flame|smoke/i;
export const CATAPULTS = [[-46, 172], [-25, 180], [27, 180], [50, 171]].map(([x, z]) => new THREE.Vector3(x, 0, z));
const CATAPULT_SCALE = 1.75;

export async function buildSiege(scene, { flames, timber }) {
  const rand = rng(23);
  // ── Catapults ──
  const catapults = [];
  for (const p of CATAPULTS) {
    const it = await instance('towers/catapults');
    const mixer = new THREE.AnimationMixer(it.root);
    for (const c of it.animations) if (/throw|weight/.test(c.name)) { const a = mixer.clipAction(c); a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; a.play(); }
    it.root.traverse((o) => { if (o.isMesh && NO_FX.test(o.material.name)) o.visible = false; });
    p.y = groundY(p.x, p.z);
    it.root.position.set(p.x, p.y + 0.05, p.z);
    it.root.scale.setScalar(CATAPULT_SCALE);
    it.root.rotation.y = Math.atan2(-p.x * 0.8, -p.z + 40); // front (+z of the model) toward the fortress
    scene.add(it.root);
    catapults.push({
      root: it.root, pos: p,
      /** Time in the throw, in seconds (0 = loaded). */
      pose(t) { mixer.stopAllAction(); for (const c of it.animations) if (/throw|weight/.test(c.name)) { const a = mixer.clipAction(c); a.setLoop(THREE.LoopOnce); a.clampWhenFinished = true; a.play(); } mixer.setTime(Math.max(0, Math.min(1.53, t))); },
    });
  }

  // ── Field ballistas: the weapon of the arbalest tower on a timber carriage ──
  const ballistas = [];
  for (const [x, z] of [[-11, 158], [12, 159]]) {
    const it = await instance('towers/arbeleste_tower');
    it.root.updateMatrixWorld(true);
    let low = 1e9;
    it.root.traverse((o) => {
      if (!o.isMesh) return;
      if (/static/i.test(o.name)) { o.visible = false; return; }
      low = Math.min(low, new THREE.Box3().setFromObject(o).min.y);
    });
    const g = new THREE.Group();
    it.root.scale.setScalar(1.5);
    it.root.position.y = -low * 1.5 + 1.5;
    it.root.rotation.y = Math.PI;
    g.add(it.root);
    const parts = [];
    const box = (px, py, pz, sx, sy, sz) => { const b = new THREE.BoxGeometry(sx, sy, sz); b.translate(px, py, pz); parts.push(b); };
    box(-0.9, 1.1, 0, 0.4, 0.5, 5); box(0.9, 1.1, 0, 0.4, 0.5, 5); box(0, 1.4, 0, 2.4, 0.3, 2.6); box(0, 1.1, 2.2, 2.2, 0.35, 0.35); box(0, 1.1, -2.2, 2.2, 0.35, 0.35);
    for (const sx of [-1.35, 1.35]) for (const sz of [-1.6, 1.6]) { const w = new THREE.CylinderGeometry(0.85, 0.85, 0.3, 14); w.rotateZ(Math.PI / 2); w.translate(sx, 0.85, sz); parts.push(w); }
    const cart = new THREE.Mesh(mergeGeometries(parts.map((b) => b.toNonIndexed())), timber);
    cart.castShadow = cart.receiveShadow = true;
    g.add(cart);
    g.position.set(x, groundY(x, z), z);
    scene.add(g);
    ballistas.push(g);
  }

  // ── Siege tower on a raft ──
  const raft = new THREE.Group();
  const logs = [];
  const put = (geo, x, y, z, rx = 0, ry = 0, rz = 0) => { const g = geo.toNonIndexed(); g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z)); logs.push(g); };
  for (let i = 0; i < 11; i++) put(new THREE.CylinderGeometry(0.62, 0.62, 17 + rand.range(-1, 1), 8), -6.2 + i * 1.24, 0.35, 0, Math.PI / 2);
  for (const z of [-6, 0, 6]) put(new THREE.BoxGeometry(14.5, 0.5, 0.8), 0, 1.0, z);
  const HT = 15.6;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) put(new THREE.BoxGeometry(0.7, HT, 0.7), sx * 3.1, 1 + HT / 2, sz * 3.1 - 1.5);
  for (const y of [5.5, 10, 15.4]) put(new THREE.BoxGeometry(6.8, 0.4, 6.8), 0, 1 + y, -1.5);
  for (let i = 0; i < 9; i++) { // plank cladding on three sides, a few boards missing
    const y = 2 + i * 1.5;
    for (const [x, z, ry] of [[-3.4, -1.5, Math.PI / 2], [3.4, -1.5, Math.PI / 2], [0, 1.9, 0]]) if (rand() > 0.12) put(new THREE.BoxGeometry(7.2, 1.28, 0.22), x, y, z, 0, ry, rand.range(-0.025, 0.025));
    if (i < 5) put(new THREE.BoxGeometry(7.2, 1.28, 0.22), 0, y, -4.9);
  }
  for (let i = 0; i < 6; i++) put(new THREE.BoxGeometry(0.8, 1.5, 0.3), -3 + i * 1.2, 1 + HT + 0.9, 1.9); // battlement at the back
  const body = new THREE.Mesh(mergeGeometries(logs), timber);
  body.castShadow = body.receiveShadow = true;
  raft.add(body);
  const ramp = new THREE.Group();
  const boards = [];
  for (let i = 0; i < 6; i++) { const b = new THREE.BoxGeometry(0.95, 0.25, 11.6); b.translate(-2.5 + i, 0, -5.8); boards.push(b); }
  const rampMesh = new THREE.Mesh(mergeGeometries(boards), timber);
  rampMesh.castShadow = true;
  ramp.add(rampMesh);
  ramp.position.set(0, 16.7, -5);
  raft.add(ramp);
  scene.add(raft);

  // ── Camp: tents, fires, stakes ──
  const canvasMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, side: THREE.DoubleSide, flatShading: true });
  const tents = [];
  for (let i = 0; i < 26; i++) {
    const x = rand.range(-78, 62);
    const z = rand.range(196, 232);
    if (tents.some((t) => Math.hypot(t.x - x, t.z - z) < 9)) continue;
    tents.push({ x, z, s: rand.range(0.85, 1.25), c: rand.pick([0xb08a4a, 0x7a6a50, 0x8a3b22, 0xa9946a, 0x4d5a3a]) });
  }
  const cone = new THREE.ConeGeometry(4.2, 5.4, 8, 1, true);
  cone.translate(0, 2.7, 0);
  const tentMesh = new THREE.InstancedMesh(cone, canvasMat, tents.length);
  tents.forEach((t, i) => {
    tentMesh.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(t.x, groundY(t.x, t.z) - 0.2, t.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * TAU), new THREE.Vector3(t.s, t.s, t.s)));
    tentMesh.setColorAt(i, new THREE.Color(t.c));
  });
  tentMesh.castShadow = tentMesh.receiveShadow = true;
  tentMesh.frustumCulled = false;
  scene.add(tentMesh);
  for (let i = 0; i < 9; i++) {
    const x = rand.range(-70, 60);
    const z = rand.range(186, 214);
    flames.push({ pos: new THREE.Vector3(x, groundY(x, z), z), size: 2.1, seed: rand() });
  }
  return { catapults, ballistas, raft, ramp };
}

/** Ballistic flight: position at u = 0..1 between two points with an arc height. */
export function flight(a, b, arc, u) {
  const p = new THREE.Vector3().lerpVectors(a, b, u);
  p.y += arc * 4 * u * (1 - u);
  return p;
}
