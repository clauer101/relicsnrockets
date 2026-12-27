/** Contact sheet of models: probe.html?m=critters/knight,towers/catapults&yaw=0&t=0.3 (camera looks along -Z). */
import * as THREE from 'three';
import { initGltfLoader, loadGltf } from '/js/world/scene/gltf_loader.js';

const q = new URLSearchParams(location.search);
const list = q.get('m').split(',');
const cols = Number(q.get('cols') || Math.ceil(Math.sqrt(list.length * 1.7)));
const rows = Math.ceil(list.length / cols);
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setScissorTest(true);
document.body.appendChild(renderer.domElement);
initGltfLoader(renderer);
const out = {};
const cw = innerWidth / cols;
const ch = innerHeight / rows;
for (const [i, name] of list.entries()) {
  const url = name.startsWith('/') ? name : `/assets/3d_high/${name}.glb`;
  const g = await loadGltf(url);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fb4c0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x665544, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 2.5);
  sun.position.set(2, 4, 3);
  scene.add(sun, g.scene);
  const mixer = new THREE.AnimationMixer(g.scene);
  for (const c of g.animations) if (!q.get('clip') || c.name.includes(q.get('clip'))) mixer.clipAction(c).play();
  mixer.setTime(Number(q.get('t') || 0));
  g.scene.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const meshes = [];
  g.scene.traverse((o) => {
    if (!o.isMesh) return;
    if (o.isSkinnedMesh) { o.computeBoundingBox(); box.union(o.boundingBox.clone().applyMatrix4(o.matrixWorld)); } else box.expandByObject(o);
    meshes.push(`${o.name}|${o.isSkinnedMesh ? 'skin' : 'mesh'}|${o.geometry.index ? o.geometry.index.count / 3 : 0}|${o.material.name}`);
  });
  const bones = [];
  g.scene.traverse((o) => { if (q.get('nodes') && !o.isMesh) bones.push(o.name); });
  const c = box.getCenter(new THREE.Vector3());
  const s = box.getSize(new THREE.Vector3());
  out[name] = { min: box.min.toArray().map((v) => +v.toFixed(2)), max: box.max.toArray().map((v) => +v.toFixed(2)), clips: g.animations.map((a) => `${a.name}:${a.duration.toFixed(2)}`), meshes, ...(q.get('nodes') ? { nodes: bones } : {}) };
  const cam = new THREE.PerspectiveCamera(30, cw / ch, 0.01, 1000);
  const yaw = Number(q.get('yaw') || 25) * Math.PI / 180;
  const d = Math.max(s.x, s.y, s.z) * 2.3;
  cam.position.set(c.x + Math.sin(yaw) * d, c.y + d * Number(q.get('up') || 0.3), c.z + Math.cos(yaw) * d);
  cam.lookAt(c);
  const x = (i % cols) * cw;
  const y = innerHeight - (Math.floor(i / cols) + 1) * ch;
  renderer.setViewport(x, y, cw, ch);
  renderer.setScissor(x, y, cw, ch);
  renderer.render(scene, cam);
  const l = document.createElement('div');
  l.className = 'l';
  l.style.cssText = `left:${x + 4}px;top:${Math.floor(i / cols) * ch + 4}px`;
  l.textContent = name;
  document.body.appendChild(l);
}
window.__probe = out;
