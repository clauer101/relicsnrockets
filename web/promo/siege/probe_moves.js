/** Check of library moves on critters and of the mounted Borin (probe_moves.html). */
import * as THREE from 'three';
import { initGltfLoader } from '/js/world/scene/gltf_loader.js';
import { forCritter, instance, mountedBorin, move } from './models.js';

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
initGltfLoader(renderer);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fb4c0);
scene.add(new THREE.HemisphereLight(0xffffff, 0x665544, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.position.set(2, 4, 3);
scene.add(sun, new THREE.GridHelper(60, 60));
const MOVES = [
  ['knight', 'CombatMelee', 'Melee_1H_Attack_Chop', 0.45], ['swordman', 'CombatMelee', 'Melee_1H_Attack_Slice_Diagonal', 0.4],
  ['crusader', 'CombatMelee', 'Melee_Blocking', 0.4], ['bowman', 'CombatRanged', 'Ranged_Bow_Draw_Up', 1.1],
  ['pikeneer', 'CombatMelee', 'Melee_2H_Attack_Stab', 0.6], ['warrior', 'General', 'Death_A', 0.7],
  ['legionary', 'MovementBasic', 'Running_A', 0.3], ['knight', 'General', 'Hit_B', 0.3], ['swordman', 'Simulation', 'Cheering', 0.6],
];
let x = -14;
for (const [name, lib, clip, t] of MOVES) {
  const it = await instance(`critters/${name}`);
  const mixer = new THREE.AnimationMixer(it.root);
  mixer.clipAction(forCritter(await move(lib, clip))).play();
  mixer.setTime(t);
  it.root.position.set(x, 0, 0);
  scene.add(it.root);
  x += 2.6;
}
const b = await mountedBorin();
b.root.position.set(x + 1.5, 0, 0);
scene.add(b.root);
b.root.updateMatrixWorld(true);
b.pose(0.3);
const cam = new THREE.PerspectiveCamera(24, innerWidth / innerHeight, 0.1, 500);
cam.position.set(8, 9, 40);
cam.lookAt(-1.5, 1.8, 0);
renderer.render(scene, cam);
window.__probe = { ok: true };
