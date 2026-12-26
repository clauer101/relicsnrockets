/**
 * Relics'n'Rockets Photo Booth — a small scene editor: place critters, towers and buildings in the medieval town,
 * fly the camera (WASD + mouse) and take screenshots. Everything runs in the browser; nothing is sent to the server.
 *
 * Data and models:
 *   - game models come from /assets/3d_high (the same files the game uses)
 *   - ./data/terrain.bin + ./data/world.json describe the town (see pipeline/export_world.py)
 *   - ./assets/nature/*.glb are the trees, flowers and crops of the town
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

import worldData from './data/world.json';
import catalog from './data/models.json';
import groupLayout from './data/layout_group.json';
import terrainUrl from './data/terrain.bin?url';

const natureUrls = import.meta.glob('./assets/nature/*.glb', { query: '?url', import: 'default', eager: true });

const $ = (id) => document.getElementById(id);
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const STORAGE_KEY = 'rnr_photobooth_v1';
const DEFAULT_SCALE = { critters: 2, towers: 3, buildings: 3.4 };

const PRESETS = {
  'Golden hour': { az: 152, el: 17, sunInt: 3.6, hemiInt: 1.7, fog: 0.0005, expo: 1.15, skyTop: '#5f8fc8', skyHor: '#f6c58f', sunCol: '#ffd6a0' },
  Noon: { az: 150, el: 58, sunInt: 3.6, hemiInt: 1.5, fog: 0.0003, expo: 1.0, skyTop: '#3d78c8', skyHor: '#cfe4f7', sunCol: '#fff3df' },
  Morning: { az: 80, el: 10, sunInt: 2.6, hemiInt: 1.0, fog: 0.0009, expo: 1.05, skyTop: '#7aa0d0', skyHor: '#f7d8c0', sunCol: '#ffcf9a' },
  Dusk: { az: 250, el: 4, sunInt: 1.8, hemiInt: 0.55, fog: 0.0008, expo: 1.0, skyTop: '#1f2f60', skyHor: '#f08a5a', sunCol: '#ff9a60' },
  Night: { az: 200, el: 28, sunInt: 0.7, hemiInt: 0.35, fog: 0.0006, expo: 1.1, skyTop: '#04061a', skyHor: '#1a2348', sunCol: '#8fa8ff' },
  Overcast: { az: 150, el: 45, sunInt: 1.2, hemiInt: 1.5, fog: 0.001, expo: 1.0, skyTop: '#8c9aaa', skyHor: '#cdd6de', sunCol: '#ffffff' },
};
const ENV_DEFAULT = { preset: 'Golden hour', ...PRESETS['Golden hour'], shadows: true, anim: true, fov: 45, camSpeed: 25, showCity: true };
let env = { ...ENV_DEFAULT };

// Camera presets: [position, look-at target] in three.js coordinates (y up, the town lies towards -z)
const CAMERAS = {
  group: [[0, 24, 170], [0, 13, 86]],
  city: [[-82, 50, 138], [0, 12, -14]],
  castle: [[-70, 48, 20], [0, 24, -62]],
  top: [[0, 260, 60], [0, 0, 0]],
};

// ---------------------------------------------------------------- renderer, scene, lights, sky
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);
const canvas = renderer.domElement;
canvas.tabIndex = 0;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.3, 5000);
camera.rotation.order = 'YXZ';
let yaw = 0;
let pitch = -0.15;

const hemi = new THREE.HemisphereLight(0xffffff, 0x5a6b3c, 1);
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -150, right: 150, top: 150, bottom: -150, near: 1, far: 700 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.6;
sun.target.position.set(0, 10, 10);
scene.add(hemi, sun, sun.target);

const skyMaterial = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  toneMapped: false,
  uniforms: { top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() } },
  vertexShader: 'varying vec3 vD;void main(){vD=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: [
    'uniform vec3 top,hor,sunCol,sunDir;varying vec3 vD;',
    'void main(){float h=clamp(vD.y,0.,1.);vec3 c=mix(hor,top,pow(h,.55));',
    'float s=max(dot(normalize(vD),normalize(sunDir)),0.);c+=sunCol*(pow(s,6.)*.18+pow(s,200.)*1.2);gl_FragColor=vec4(c,1.);',
    '#include <colorspace_fragment>',
    '}',
  ].join('\n'),
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 16), skyMaterial);
sky.renderOrder = -1;
sky.frustumCulled = false;
scene.add(sky);

const worldGroup = new THREE.Group(); // terrain, water, town props
const itemRoot = new THREE.Group(); // the figures the user edits
scene.add(worldGroup, itemRoot);
const selectionBox = new THREE.BoxHelper(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)), 0xffd24a);
selectionBox.visible = false;
scene.add(selectionBox);
const transform = new TransformControls(camera, canvas);
transform.setSize(0.9);
scene.add(transform.getHelper());

// ---------------------------------------------------------------- environment
const presetSelect = $('preset');
for (const name of Object.keys(PRESETS)) {
  const o = document.createElement('option');
  o.textContent = name;
  presetSelect.appendChild(o);
}

function applyEnv() {
  const az = env.az * RAD;
  const el = env.el * RAD;
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  sun.position.copy(sun.target.position).addScaledVector(dir, 400);
  sun.color.set(env.sunCol);
  sun.intensity = env.sunInt;
  hemi.intensity = env.hemiInt;
  hemi.color.set(env.skyTop).lerp(new THREE.Color('#ffffff'), 0.5);
  skyMaterial.uniforms.top.value.set(env.skyTop);
  skyMaterial.uniforms.hor.value.set(env.skyHor);
  skyMaterial.uniforms.sunDir.value.copy(dir);
  skyMaterial.uniforms.sunCol.value.set(env.sunCol);
  scene.fog = new THREE.FogExp2(env.skyHor, env.fog);
  renderer.toneMappingExposure = env.expo;
  sun.castShadow = env.shadows;
  camera.fov = env.fov;
  camera.updateProjectionMatrix();
  worldGroup.traverse((o) => {
    if (o.userData.city) o.visible = env.showCity;
  });
  const setRange = (id, value, label) => {
    $(id).value = value;
    $(label).textContent = String(+Number(value).toFixed(4));
  };
  setRange('sunAz', env.az, 'vAz');
  setRange('sunEl', env.el, 'vEl');
  setRange('sunInt', env.sunInt, 'vInt');
  setRange('hemiInt', env.hemiInt, 'vHemi');
  setRange('fog', env.fog, 'vFog');
  setRange('expo', env.expo, 'vExpo');
  setRange('fov', env.fov, 'vFov');
  setRange('camSpeed', env.camSpeed, 'vCam');
  $('skyTop').value = env.skyTop;
  $('skyHor').value = env.skyHor;
  $('sunCol').value = env.sunCol;
  $('shadows').checked = env.shadows;
  $('anim').checked = env.anim;
  $('showCity').checked = env.showCity;
  presetSelect.value = env.preset;
  for (const it of items) it.object.traverse((o) => { if (o.isMesh) o.castShadow = env.shadows; });
  save();
}

presetSelect.onchange = () => {
  env = { ...env, preset: presetSelect.value, ...PRESETS[presetSelect.value] };
  applyEnv();
};
const bindEnv = (id, key, numeric = true) => {
  $(id).oninput = () => {
    env[key] = numeric ? parseFloat($(id).value) : $(id).value;
    env.preset = '';
    applyEnv();
  };
};
bindEnv('sunAz', 'az'); bindEnv('sunEl', 'el'); bindEnv('sunInt', 'sunInt'); bindEnv('hemiInt', 'hemiInt');
bindEnv('fog', 'fog'); bindEnv('expo', 'expo');
bindEnv('skyTop', 'skyTop', false); bindEnv('skyHor', 'skyHor', false); bindEnv('sunCol', 'sunCol', false);
$('fov').oninput = () => { env.fov = Number($('fov').value); applyEnv(); };
$('camSpeed').oninput = () => { env.camSpeed = Number($('camSpeed').value); applyEnv(); };
$('shadows').onchange = () => { env.shadows = $('shadows').checked; applyEnv(); };
$('anim').onchange = () => { env.anim = $('anim').checked; applyEnv(); };
$('showCity').onchange = () => { env.showCity = $('showCity').checked; applyEnv(); };

// ---------------------------------------------------------------- loading helpers
function setBusy(text) {
  const el = $('busy');
  el.textContent = text || '';
  el.style.display = text ? 'flex' : 'none';
}

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
loader.setKTX2Loader(new KTX2Loader().setTranscoderPath('/basis/').detectSupport(renderer)); // game models: KTX2 textures

function modelUrl(key) {
  if (key.startsWith('nature/')) return natureUrls[`./assets/${key}.glb`];
  return `/assets/3d_high/${key}.glb`;
}

const isKnownModel = (key) => {
  if (typeof key !== 'string') return false;
  const [category, name] = key.split('/');
  return Array.isArray(catalog[category]) && catalog[category].includes(name);
};

const templates = new Map();
/** Loads a model once; resolves to { scene, clips, minY } or null when it cannot be loaded. */
function getTemplate(key) {
  if (!templates.has(key)) {
    templates.set(key, (async () => {
      try {
        const gltf = await loader.loadAsync(modelUrl(key));
        const hitSpheres = [];
        gltf.scene.traverse((o) => { if (/^Icosphere/.test(o.name)) hitSpheres.push(o); }); // invisible hit shapes of the game models
        hitSpheres.forEach((o) => o.parent.remove(o));
        gltf.scene.updateMatrixWorld(true);
        const minY = new THREE.Box3().setFromObject(gltf.scene).min.y;
        return { scene: gltf.scene, clips: gltf.animations, minY };
      } catch (err) {
        console.warn('model failed to load:', key, err);
        return null;
      }
    })());
  }
  return templates.get(key);
}

// ---------------------------------------------------------------- terrain and town
let terrain = null; // { n, size, step, heights }

/** Ground height at (x, z): exact on the terrain triangles (same split as the mesh). */
function groundAt(x, z) {
  if (!terrain) return 0;
  const { n, size, step, heights } = terrain;
  const u = (x + size / 2) / step;
  const v = (size / 2 - z) / step;
  if (u < 0 || v < 0 || u >= n || v >= n) return 0;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const fu = u - i;
  const fv = v - j;
  const w = n + 1;
  const h00 = heights[j * w + i];
  const h10 = heights[j * w + i + 1];
  const h01 = heights[(j + 1) * w + i];
  const h11 = heights[(j + 1) * w + i + 1];
  return fu + fv <= 1 ? h00 + fu * (h10 - h00) + fv * (h01 - h00) : h11 + (1 - fu) * (h01 - h11) + (1 - fv) * (h10 - h11);
}

const srgbToLinear = (b) => {
  const c = b / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

async function buildTerrain() {
  const buffer = await (await fetch(terrainUrl)).arrayBuffer();
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== 0x54524e52) throw new Error('terrain.bin: bad header'); // "RNRT"
  const n = dv.getUint32(8, true);
  const size = dv.getFloat32(12, true);
  const w = n + 1;
  const heights = new Float32Array(buffer, 16, w * w);
  const rgb = new Uint8Array(buffer, 16 + w * w * 4, w * w * 3);
  const step = size / n;
  terrain = { n, size, step, heights };

  const positions = new Float32Array(w * w * 3);
  const colors = new Float32Array(w * w * 3);
  const lut = Array.from({ length: 256 }, (_, b) => srgbToLinear(b));
  for (let j = 0; j < w; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      positions[k * 3] = -size / 2 + i * step;
      positions[k * 3 + 1] = heights[k];
      positions[k * 3 + 2] = size / 2 - j * step;
      colors[k * 3] = lut[rgb[k * 3]];
      colors[k * 3 + 1] = lut[rgb[k * 3 + 1]];
      colors[k * 3 + 2] = lut[rgb[k * 3 + 2]];
    }
  }
  const index = new Uint32Array(n * n * 6);
  let p = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * w + i;
      index.set([a, a + 1, a + w, a + 1, a + w + 1, a + w], p);
      p += 6;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }));
  mesh.receiveShadow = true;
  worldGroup.add(mesh);

  const { z, size: waterSize, color } = worldData.water;
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(waterSize, waterSize).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color, roughness: 0.1, transparent: true, opacity: 0.8 }),
  );
  water.position.y = z;
  worldGroup.add(water);
}

/** Town props from world.json: [model, x, y, rot, sx, sy, sz, lift] in Blender coordinates (z up). */
async function buildTown() {
  const keys = [...new Set(worldData.placements.map((p) => p[0]))];
  const loaded = new Map(await Promise.all(keys.map(async (k) => [k, await getTemplate(k)])));
  const town = new THREE.Group();
  for (const [key, x, y, rot, sx, sy, sz, lift] of worldData.placements) {
    const template = loaded.get(key);
    if (!template) continue;
    const object = cloneSkinned(template.scene);
    const wrapper = new THREE.Group();
    wrapper.add(object);
    wrapper.scale.set(sx, sz, sy); // Blender (x, y, z) scale -> three (x, z, y)
    wrapper.rotation.y = rot * RAD;
    wrapper.position.set(x, groundAt(x, -y) - template.minY * sz + lift, -y);
    const casts = !key.startsWith('nature/');
    wrapper.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = casts;
        o.receiveShadow = true;
        const mat = Array.isArray(o.material) ? o.material[0] : o.material;
        if (mat && mat.map && /leaf|leaves|grass|flower/i.test(mat.name || '')) mat.alphaTest = 0.5;
      }
    });
    wrapper.updateMatrixWorld(true);
    town.add(wrapper);
  }
  town.userData.city = true;
  town.traverse((o) => { o.userData.city = true; });
  worldGroup.add(town);
}

// ---------------------------------------------------------------- figures (items)
const items = [];
let nextId = 1;
let selected = null;
const nameCounters = {};

/** d = { m: 'critters/knight', x, z, ry (deg), s, lift } in three.js coordinates. Returns the item or null. */
async function addItem(d) {
  const template = await getTemplate(d.m);
  if (!template) return null;
  const object = cloneSkinned(template.scene);
  const wrapper = new THREE.Group();
  wrapper.add(object);
  const base = d.m.split('/').pop();
  nameCounters[base] = (nameCounters[base] || 0) + 1;
  const item = { id: nextId++, m: d.m, object: wrapper, minY: template.minY, lift: d.lift || 0, ry: d.ry || 0, s: d.s || 1, mixer: null, name: `${base} #${nameCounters[base]}` };
  wrapper.userData.itemId = item.id;
  wrapper.position.set(d.x, 0, d.z);
  wrapper.rotation.y = item.ry * RAD;
  wrapper.scale.setScalar(item.s);
  if (template.clips.length) {
    item.mixer = new THREE.AnimationMixer(object);
    const clip = template.clips.find((c) => /walk|run|idle/i.test(c.name)) || template.clips[0];
    const action = item.mixer.clipAction(clip);
    action.play();
    action.time = Math.random() * clip.duration;
  }
  wrapper.traverse((o) => { if (o.isMesh) o.castShadow = env.shadows; });
  itemRoot.add(wrapper);
  items.push(item);
  snap(item);
  refreshList();
  save();
  return item;
}

/** Puts the item on the ground (plus its own height offset). */
function snap(item) {
  const p = item.object.position;
  p.y = groundAt(p.x, p.z) + item.lift - item.minY * item.s;
}

function removeItem(item) {
  if (selected === item) select(null);
  itemRoot.remove(item.object);
  items.splice(items.indexOf(item), 1);
  refreshList();
  save();
}

function clearAll() {
  select(null);
  while (items.length) removeItem(items[0]);
}

// ---------------------------------------------------------------- selection, list, number fields
const list = $('list');
function refreshList() {
  const filter = $('filter').value.toLowerCase();
  list.replaceChildren();
  for (const item of items) {
    if (filter && !item.name.toLowerCase().includes(filter)) continue;
    const option = document.createElement('option');
    option.value = String(item.id);
    option.textContent = item.name;
    option.selected = item === selected;
    list.appendChild(option);
  }
  $('count').textContent = `${items.length} objects`;
}
$('filter').oninput = refreshList;
list.onchange = () => select(items.find((i) => String(i.id) === list.value) || null);

function select(item) {
  selected = item;
  if (item) {
    selectionBox.visible = true;
    updateBox();
    attachGizmo();
  } else {
    selectionBox.visible = false;
    transform.detach();
  }
  for (const option of list.options) option.selected = !!selected && option.value === String(selected.id);
  updateFields();
}

function updateBox() {
  if (selected) selectionBox.setFromObject(selected.object);
}

function updateFields() {
  $('selname').textContent = selected ? selected.name : '– nothing selected –';
  const set = (id, value) => { if (document.activeElement !== $(id)) $(id).value = value; };
  if (selected) {
    set('nX', selected.object.position.x.toFixed(2));
    set('nZ', selected.object.position.z.toFixed(2));
    set('nL', selected.lift.toFixed(2));
    set('nR', (((selected.ry % 360) + 360) % 360).toFixed(0));
    set('nS', selected.s.toFixed(3));
  }
}

const bindNumber = (id, apply) => {
  $(id).onchange = () => {
    if (!selected) return;
    const v = parseFloat($(id).value);
    if (Number.isFinite(v)) apply(v);
    snap(selected);
    updateBox();
    updateFields();
    save();
  };
};
bindNumber('nX', (v) => { selected.object.position.x = v; });
bindNumber('nZ', (v) => { selected.object.position.z = v; });
bindNumber('nL', (v) => { selected.lift = v; });
bindNumber('nR', (v) => { selected.ry = v; selected.object.rotation.y = v * RAD; });
bindNumber('nS', (v) => { if (v > 0.05) { selected.s = v; selected.object.scale.setScalar(v); } });

// ---------------------------------------------------------------- manipulation buttons
function cameraForwardXZ() {
  const f = new THREE.Vector3();
  camera.getWorldDirection(f);
  f.y = 0;
  if (f.lengthSq() < 1e-6) f.set(0, 0, -1);
  return f.normalize();
}

/** dx: right, df: forward, dy: up — multiples of the step size. */
function move(dx, df, dy) {
  if (!selected) return;
  const step = parseFloat($('stepPos').value);
  if ($('camRel').checked) {
    const f = cameraForwardXZ();
    const r = new THREE.Vector3(-f.z, 0, f.x);
    selected.object.position.addScaledVector(r, dx * step).addScaledVector(f, df * step);
  } else {
    selected.object.position.x += dx * step;
    selected.object.position.z -= df * step;
  }
  selected.lift += dy * step;
  snap(selected);
  updateBox();
  updateFields();
  save();
}
document.querySelectorAll('[data-mv]').forEach((b) => {
  b.onclick = () => {
    const [dx, df, dy] = b.dataset.mv.split(',').map(Number);
    move(dx, df, dy);
  };
});
$('padGround').onclick = groundSelected;

function groundSelected() {
  if (!selected) return;
  selected.lift = 0;
  snap(selected);
  updateBox();
  updateFields();
  save();
}

function rotate(deg) {
  if (!selected) return;
  selected.ry += deg;
  selected.object.rotation.y = selected.ry * RAD;
  updateBox();
  updateFields();
  save();
}
$('rotL').onclick = () => rotate(parseFloat($('stepRot').value));
$('rotR').onclick = () => rotate(-parseFloat($('stepRot').value));
$('rotFace').onclick = () => {
  if (!selected) return;
  const p = selected.object.position;
  selected.ry = Math.atan2(camera.position.x - p.x, camera.position.z - p.z) * DEG;
  selected.object.rotation.y = selected.ry * RAD;
  updateBox();
  updateFields();
  save();
};

function scaleBy(factor) {
  if (!selected) return;
  selected.s = Math.min(100, Math.max(0.05, selected.s * factor));
  selected.object.scale.setScalar(selected.s);
  snap(selected);
  updateBox();
  updateFields();
  save();
}
$('scPlus').onclick = () => scaleBy(1 + parseFloat($('stepScale').value));
$('scMinus').onclick = () => scaleBy(1 / (1 + parseFloat($('stepScale').value)));
$('scDouble').onclick = () => scaleBy(2);
$('scHalf').onclick = () => scaleBy(0.5);
$('scReset').onclick = () => {
  if (!selected) return;
  selected.s = 1;
  selected.object.scale.setScalar(1);
  snap(selected);
  updateBox();
  updateFields();
  save();
};
$('btnDel').onclick = () => { if (selected) removeItem(selected); };
$('btnGround').onclick = groundSelected;
$('btnDup').onclick = async () => {
  if (!selected) return;
  const s = selected;
  const copy = await addItem({ m: s.m, x: s.object.position.x + 3 * s.s, z: s.object.position.z, ry: s.ry, s: s.s, lift: s.lift });
  if (copy) select(copy);
};
$('btnFocus').onclick = focusSelected;

function focusSelected() {
  if (!selected) return;
  const box = new THREE.Box3().setFromObject(selected.object);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3()).length();
  const f = cameraForwardXZ();
  camera.position.copy(center).addScaledVector(f, -Math.max(size * 1.6, 6));
  camera.position.y = center.y + size * 0.25;
  lookAt(center);
}

// Gizmo
let gizmoMode = 'none';
let gizmoDragging = false;
function attachGizmo() {
  if (!selected || gizmoMode === 'none') {
    transform.detach();
    return;
  }
  transform.setMode(gizmoMode);
  transform.attach(selected.object);
  transform.showX = gizmoMode !== 'rotate';
  transform.showZ = gizmoMode !== 'rotate';
  transform.showY = true;
}
document.querySelectorAll('[data-gz]').forEach((b) => {
  b.onclick = () => {
    gizmoMode = b.dataset.gz;
    document.querySelectorAll('[data-gz]').forEach((x) => x.classList.toggle('on', x === b));
    attachGizmo();
  };
});
transform.addEventListener('objectChange', () => {
  if (!selected) return;
  const o = selected.object;
  const axis = transform.axis || '';
  if (gizmoMode === 'translate') {
    const g = groundAt(o.position.x, o.position.z);
    if (axis.includes('Y')) selected.lift = o.position.y - g + selected.minY * selected.s;
    else snap(selected);
  } else if (gizmoMode === 'rotate') {
    selected.ry = o.rotation.y * DEG;
    o.rotation.x = 0;
    o.rotation.z = 0;
  } else if (gizmoMode === 'scale') {
    const s = axis === 'XYZ' || axis.includes('X') ? o.scale.x : axis.includes('Y') ? o.scale.y : o.scale.z;
    selected.s = Math.min(100, Math.max(0.05, s));
    o.scale.setScalar(selected.s);
  }
  updateBox();
  updateFields();
});
transform.addEventListener('dragging-changed', (e) => {
  gizmoDragging = e.value;
  if (!e.value) save();
});

// ---------------------------------------------------------------- adding figures
function fillModelSelect() {
  const category = $('addCat').value;
  const select = $('addModel');
  select.replaceChildren();
  for (const name of catalog[category]) {
    const option = document.createElement('option');
    option.value = `${category}/${name}`;
    option.textContent = name;
    select.appendChild(option);
  }
  $('addScale').value = DEFAULT_SCALE[category];
}
$('addCat').onchange = fillModelSelect;

/** Point on the ground in the middle of the view (or 20 m ahead). */
function pointAheadOnGround() {
  const f = new THREE.Vector3();
  camera.getWorldDirection(f);
  const p = camera.position.clone();
  for (let t = 1; t < 400; t += 1) {
    p.copy(camera.position).addScaledVector(f, t);
    if (p.y <= groundAt(p.x, p.z)) return p;
  }
  return camera.position.clone().addScaledVector(f, 20);
}
$('btnAdd').onclick = async () => {
  const p = pointAheadOnGround();
  const ry = Math.atan2(camera.position.x - p.x, camera.position.z - p.z) * DEG;
  const item = await addItem({ m: $('addModel').value, x: p.x, z: p.z, ry, s: parseFloat($('addScale').value) || 1 });
  if (item) select(item);
};

// ---------------------------------------------------------------- camera: fly + look
const keys = new Set();
let looking = false;
let ctrlDown = false;

function lookAt(target) {
  const d = target.clone().sub(camera.position);
  yaw = Math.atan2(-d.x, -d.z);
  pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
}
function setCamera(name) {
  const [position, target] = CAMERAS[name];
  camera.position.set(...position);
  lookAt(new THREE.Vector3(...target));
  save();
}
document.querySelectorAll('[data-cam]').forEach((b) => { b.onclick = () => setCamera(b.dataset.cam); });

const updateGizmoEnabled = () => { transform.enabled = !looking && !ctrlDown; };
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  if (e.button === 2) {
    looking = true;
    updateGizmoEnabled();
    canvas.focus();
    canvas.requestPointerLock?.();
  }
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 2) {
    looking = false;
    updateGizmoEnabled();
    document.exitPointerLock?.();
  }
});
window.addEventListener('mousemove', (e) => {
  if (!looking) return;
  yaw -= e.movementX * 0.0022;
  pitch = Math.max(-1.5, Math.min(1.5, pitch - e.movementY * 0.0022));
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const f = new THREE.Vector3();
  camera.getWorldDirection(f);
  camera.position.addScaledVector(f, -e.deltaY * env.camSpeed * 0.004);
}, { passive: false });

const isTyping = () => {
  const a = document.activeElement;
  return !!a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && ['text', 'number', 'search', ''].includes(a.type)));
};
const selectFocused = () => document.activeElement?.tagName === 'SELECT';
const FLY_KEYS = { KeyW: 'w', KeyA: 'a', KeyS: 's', KeyD: 'd', KeyQ: 'q', KeyE: 'e' };

window.addEventListener('keydown', (e) => {
  if (e.key === 'Control') {
    ctrlDown = true;
    updateGizmoEnabled();
    canvas.style.cursor = 'grab';
  }
  if (isTyping()) return;
  if (FLY_KEYS[e.code] && !e.ctrlKey && !e.metaKey) {
    keys.add(FLY_KEYS[e.code]);
    e.preventDefault();
    return;
  }
  if (e.key === 'Shift') keys.add('shift');
  if (!selected || selectFocused()) return;
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  if (arrows[e.key]) { move(arrows[e.key][0], arrows[e.key][1], 0); e.preventDefault(); }
  else if (e.key === 'PageUp') { move(0, 0, 1); e.preventDefault(); }
  else if (e.key === 'PageDown') { move(0, 0, -1); e.preventDefault(); }
  else if (e.key === '[') rotate(parseFloat($('stepRot').value));
  else if (e.key === ']') rotate(-parseFloat($('stepRot').value));
  else if (e.key === '+' || e.key === '=') scaleBy(1 + parseFloat($('stepScale').value));
  else if (e.key === '-') scaleBy(1 / (1 + parseFloat($('stepScale').value)));
  else if (e.key === 'Delete') removeItem(selected);
  else if (e.code === 'KeyF') focusSelected();
});
window.addEventListener('keyup', (e) => {
  if (e.key === 'Control') {
    ctrlDown = false;
    updateGizmoEnabled();
    canvas.style.cursor = '';
  }
  if (FLY_KEYS[e.code]) keys.delete(FLY_KEYS[e.code]);
  if (e.key === 'Shift') keys.delete('shift');
});
window.addEventListener('blur', () => {
  keys.clear();
  ctrlDown = false;
  updateGizmoEnabled();
  canvas.style.cursor = '';
});

// ---------------------------------------------------------------- picking, Ctrl+drag, Ctrl+wheel
const raycaster = new THREE.Raycaster();
function setRay(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
  raycaster.far = 3000;
}
function pickAt(clientX, clientY) {
  setRay(clientX, clientY);
  const hits = raycaster.intersectObjects(itemRoot.children, true);
  if (!hits.length) return null;
  let o = hits[0].object;
  while (o && o.userData.itemId == null) o = o.parent;
  return items.find((i) => i.id === o?.userData.itemId) || null;
}
/** Where the mouse ray meets the terrain (marched, because the ground is a height field). */
function groundHit(clientX, clientY) {
  setRay(clientX, clientY);
  const { origin, direction } = raycaster.ray;
  let prev = 0;
  for (let t = 1; t < 1500; t += t < 200 ? 1 : 4) {
    const x = origin.x + direction.x * t;
    const y = origin.y + direction.y * t;
    const z = origin.z + direction.z * t;
    if (y <= groundAt(x, z)) {
      let lo = prev;
      let hi = t;
      for (let k = 0; k < 12; k++) {
        const mid = (lo + hi) / 2;
        const gy = groundAt(origin.x + direction.x * mid, origin.z + direction.z * mid);
        if (origin.y + direction.y * mid <= gy) hi = mid; else lo = mid;
      }
      return new THREE.Vector3(origin.x + direction.x * hi, 0, origin.z + direction.z * hi);
    }
    prev = t;
  }
  return null;
}

let downPos = null;
let downAxis = null;
let drag = null;
let dragPos = null;

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  if (e.ctrlKey) { // Ctrl + drag: move a figure over the ground
    const item = pickAt(e.clientX, e.clientY);
    if (item) {
      select(item);
      const g = groundHit(e.clientX, e.clientY);
      drag = { item, ox: g ? item.object.position.x - g.x : 0, oz: g ? item.object.position.z - g.z : 0 };
      dragPos = [e.clientX, e.clientY];
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = 'grabbing';
      e.preventDefault();
    }
    downPos = null;
    return;
  }
  downPos = [e.clientX, e.clientY];
  downAxis = transform.axis;
});
canvas.addEventListener('pointermove', (e) => { if (drag) dragPos = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (drag && e.button === 0) {
    drag = null;
    dragPos = null;
    canvas.style.cursor = ctrlDown ? 'grab' : '';
    save();
    return;
  }
  if (e.button !== 0 || !downPos) return;
  const moved = Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]);
  downPos = null;
  if (moved > 5 || downAxis || gizmoDragging) return;
  select(pickAt(e.clientX, e.clientY));
});

function stepDrag() {
  if (!drag || !dragPos) return;
  const g = groundHit(dragPos[0], dragPos[1]);
  dragPos = null;
  if (!g) return;
  drag.item.object.position.x = g.x + drag.ox;
  drag.item.object.position.z = g.z + drag.oz;
  snap(drag.item);
  updateBox();
  updateFields();
}

let rotateAccumulator = 0;
canvas.addEventListener('wheel', (e) => { // Ctrl + wheel: rotate the figure under the cursor (or the selected one)
  if (!e.ctrlKey) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const hit = pickAt(e.clientX, e.clientY);
  if (hit && hit !== selected) select(hit);
  if (!selected) return;
  rotateAccumulator += e.deltaY;
  while (Math.abs(rotateAccumulator) >= 100) {
    const step = parseFloat($('stepRot').value);
    rotate(rotateAccumulator > 0 ? -step : step);
    rotateAccumulator -= Math.sign(rotateAccumulator) * 100;
  }
}, { passive: false, capture: true });

// ---------------------------------------------------------------- save / load / screenshot
let saveTimer = null;
function snapshot() {
  return {
    v: 1,
    env,
    cam: { p: camera.position.toArray(), yaw, pitch },
    items: items.map((i) => ({
      m: i.m,
      x: +i.object.position.x.toFixed(3),
      z: +i.object.position.z.toFixed(3),
      ry: +i.ry.toFixed(2),
      s: +i.s.toFixed(4),
      lift: +i.lift.toFixed(3),
    })),
  };
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot())); } catch { /* storage full or blocked: not critical */ }
  }, 400);
}

const finite = (v, fallback, lo, hi) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : fallback);
/** Sanitizes a figure from a saved file: unknown models are dropped, numbers are clamped. */
function cleanItem(d) {
  if (!d || !isKnownModel(d.m)) return null;
  return { m: d.m, x: finite(d.x, 0, -2000, 2000), z: finite(d.z, 0, -2000, 2000), ry: finite(d.ry, 0, -100000, 100000), s: finite(d.s, 1, 0.05, 100), lift: finite(d.lift, 0, -100, 500) };
}
const cleanColor = (c, fallback) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c : fallback);

async function loadSnapshot(data, { keepCamera = false } = {}) {
  setBusy('Loading scene …');
  clearAll();
  if (data.env && typeof data.env === 'object') {
    const e = data.env;
    env = {
      ...ENV_DEFAULT,
      preset: typeof e.preset === 'string' ? e.preset : '',
      az: finite(e.az, ENV_DEFAULT.az, 0, 360), el: finite(e.el, ENV_DEFAULT.el, 0, 90), sunInt: finite(e.sunInt, ENV_DEFAULT.sunInt, 0, 20),
      hemiInt: finite(e.hemiInt, ENV_DEFAULT.hemiInt, 0, 10), fog: finite(e.fog, ENV_DEFAULT.fog, 0, 0.05), expo: finite(e.expo, ENV_DEFAULT.expo, 0.1, 5),
      skyTop: cleanColor(e.skyTop, ENV_DEFAULT.skyTop), skyHor: cleanColor(e.skyHor, ENV_DEFAULT.skyHor), sunCol: cleanColor(e.sunCol, ENV_DEFAULT.sunCol),
      shadows: e.shadows !== false, anim: e.anim !== false, showCity: e.showCity !== false, fov: finite(e.fov, ENV_DEFAULT.fov, 10, 120),
      camSpeed: finite(e.camSpeed, ENV_DEFAULT.camSpeed, 1, 500),
    };
  }
  if (!keepCamera && data.cam && Array.isArray(data.cam.p)) {
    camera.position.set(finite(data.cam.p[0], 0, -5000, 5000), finite(data.cam.p[1], 30, -100, 5000), finite(data.cam.p[2], 100, -5000, 5000));
    yaw = finite(data.cam.yaw, 0, -100, 100);
    pitch = finite(data.cam.pitch, 0, -1.5, 1.5);
  }
  const wanted = (Array.isArray(data.items) ? data.items : []).map(cleanItem).filter(Boolean).slice(0, 600);
  let done = 0;
  for (const d of wanted) {
    await addItem(d);
    setBusy(`Loading figures … ${++done}/${wanted.length}`);
  }
  applyEnv();
  setBusy('');
}

$('btnSave').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(snapshot(), null, 1)], { type: 'application/json' }));
  a.download = 'rnr-photobooth-scene.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('btnLoad').onclick = () => $('file').click();
$('file').onchange = async () => {
  const file = $('file').files[0];
  if (!file) return;
  try {
    await loadSnapshot(JSON.parse(await file.text()));
  } catch (err) {
    setBusy('');
    window.alert(`Could not load the file: ${err.message}`);
  }
  $('file').value = '';
};
$('clearAll').onclick = () => { if (window.confirm('Remove all figures?')) clearAll(); };
$('btnShot').onclick = () => {
  const boxWasVisible = selectionBox.visible;
  const gizmo = transform.getHelper();
  const gizmoWasVisible = gizmo.visible;
  selectionBox.visible = false;
  gizmo.visible = false;
  renderer.render(scene, camera);
  canvas.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'rnr-photobooth.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    selectionBox.visible = boxWasVisible;
    gizmo.visible = gizmoWasVisible;
  });
};

/** The default group photo: every critter once, staggered rows. Data are in Blender coordinates (y forward, rot in degrees). */
function groupItems() {
  return groupLayout.map((d) => ({ m: d.m, x: d.x, z: -d.y, ry: d.rot, s: d.s, lift: d.lift }));
}
async function loadGroup() {
  await loadSnapshot({ env: { ...ENV_DEFAULT }, items: groupItems(), cam: { p: CAMERAS.group[0], yaw: 0, pitch: 0 } });
  setCamera('group');
}
$('loadGroup').onclick = loadGroup;

// ---------------------------------------------------------------- main loop
const clock = new THREE.Clock();
const hud = $('hud');
let hudTimer = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  camera.rotation.set(pitch, yaw, 0);
  const speed = env.camSpeed * (keys.has('shift') ? 4 : 1);
  if (keys.size) {
    const f = new THREE.Vector3();
    camera.getWorldDirection(f);
    const r = new THREE.Vector3().crossVectors(f, camera.up).normalize();
    const v = new THREE.Vector3();
    if (keys.has('w')) v.add(f);
    if (keys.has('s')) v.sub(f);
    if (keys.has('d')) v.add(r);
    if (keys.has('a')) v.sub(r);
    if (keys.has('e')) v.y += 1;
    if (keys.has('q')) v.y -= 1;
    if (v.lengthSq()) camera.position.addScaledVector(v.normalize(), speed * dt);
  }
  if (env.anim) for (const item of items) item.mixer?.update(dt);
  sky.position.copy(camera.position);
  stepDrag();
  if (selected) selectionBox.setFromObject(selected.object);
  renderer.render(scene, camera);
  hudTimer += dt;
  if (hudTimer > 0.25) {
    hudTimer = 0;
    const p = camera.position;
    hud.replaceChildren();
    const line = (label, text) => {
      const b = document.createElement('b');
      b.textContent = label;
      hud.append(b, ` ${text}`, document.createElement('br'));
    };
    line('Camera', `${p.x.toFixed(0)} / ${p.y.toFixed(0)} / ${p.z.toFixed(0)} · speed ${speed.toFixed(0)} m/s`);
    if (selected) line('Selection', `${selected.name} · scale ${selected.s.toFixed(2)}`);
    hud.lastChild?.remove();
  }
});
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
$('toggle').onclick = () => $('panel').classList.toggle('hidden');

// ---------------------------------------------------------------- start
(async () => {
  fillModelSelect();
  setBusy('Loading town …');
  try {
    await buildTerrain();
    await buildTown();
  } catch (err) {
    console.error(err);
    setBusy('');
    window.alert(`The photo booth could not load its terrain: ${err.message}`);
    return;
  }
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch { saved = null; }
  if (saved && Array.isArray(saved.items)) await loadSnapshot(saved);
  else await loadGroup();
  applyEnv();
})();
