/**
 * Renders the icon of every critter and ruler from its 3D model:
 * assets/3d_high/critters/<name>.glb       -> assets/sprites/critter_icons/<name>.webp
 * assets/3d_high/critters/ruler_<name>.glb -> assets/sprites/ruler/<name>.webp
 * (walk pose, transparent background, cropped to the figure, same size for both).
 *
 * Run from web/ after a model changed; needs the models and Microsoft Edge:
 *   node scripts/render-critter-icons.mjs            # critters and rulers
 *   node scripts/render-critter-icons.mjs rulers     # only the rulers (or: critters)
 */

import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELS = path.join(WEB, 'assets/3d_high/critters');
const OUT = path.join(WEB, 'assets/sprites/critter_icons');
const OUT_RULER = path.join(WEB, 'assets/sprites/ruler');
/** 4× the size of a symbol in the wave timeline. */
const ICON = { w: 96, h: 112 };

const only = process.argv[2]; // 'critters' | 'rulers' | undefined (both)
if (only && !['critters', 'rulers'].includes(only)) throw new Error(`unknown argument "${only}" (critters | rulers)`);
const models = fs.readdirSync(MODELS).filter((f) => f.endsWith('.glb')).map((f) => f.slice(0, -4));
/** model name -> icon file; a ruler icon is named like the ruler (ruler_maja -> ruler/maja.webp, rulers.yaml `animation:`). */
const jobs = models
  .filter((n) => (n.startsWith('ruler_') ? only !== 'critters' : only !== 'rulers'))
  .map((n) => ({ name: n, file: n.startsWith('ruler_') ? path.join(OUT_RULER, `${n.slice(6)}.webp`) : path.join(OUT, `${n}.webp`) }));

const PAGE = `<!doctype html><body>
<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const SIZE = 768;
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setSize(SIZE, SIZE);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  .setKTX2Loader(new KTX2Loader().setTranscoderPath('/public/basis/').detectSupport(renderer));

/** Canvas of the pixels that are not transparent. */
function crop(source) {
  const all = new OffscreenCanvas(SIZE, SIZE).getContext('2d', { willReadFrequently: true });
  all.drawImage(source, 0, 0);
  const { data } = all.getImageData(0, 0, SIZE, SIZE);
  let x0 = SIZE, y0 = SIZE, x1 = 0, y1 = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (data[(y * SIZE + x) * 4 + 3] < 16) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  return { canvas: all.canvas, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

window.renderIcon = async (name, width, height) => {
  const gltf = await loader.loadAsync('/assets/3d_high/critters/' + name + '.glb');
  const model = gltf.scene;
  if (gltf.animations.length) {
    const mixer = new THREE.AnimationMixer(model);
    mixer.clipAction(gltf.animations[0]).play();
    mixer.setTime(gltf.animations[0].duration * 0.25);
  }
  // No environment map here: fully metallic materials (rulers Alric, Borin) would render almost black
  model.traverse((o) => { for (const m of [o.material].flat()) if (m && m.metalness > 0.2) m.metalness = 0.2; });
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(2, 3, 4);
  scene.add(model, new THREE.HemisphereLight(0xffffff, 0x776655, 2.8), sun);
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model, true);
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2 * 1.2;
  const camera = new THREE.OrthographicCamera(-radius, radius, radius, -radius, radius * 0.01, radius * 20);
  // Front view, slightly from above; the helicopter from higher up, edge-on its rotor would vanish
  camera.position.set(0, name === 'heli' ? 0.75 : 0.2, 1).normalize().multiplyScalar(radius * 5).add(center);
  camera.lookAt(center);
  renderer.render(scene, camera);

  const src = crop(renderer.domElement);
  const scale = Math.min(width / src.w, height / src.h);
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const g = out.getContext('2d');
  g.imageSmoothingQuality = 'high';
  // centered, standing on the bottom edge
  g.drawImage(src.canvas, src.x, src.y, src.w, src.h, (width - src.w * scale) / 2, height - src.h * scale, src.w * scale, src.h * scale);
  return out.toDataURL('image/webp', 0.9);
};
window.ready = true;
</script></body>`;

const TYPES = { '.js': 'text/javascript', '.jpg': 'image/jpeg', '.png': 'image/png' };

const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e.message));
  await page.route('http://icons.local/**', (route) => {
    const url = new URL(route.request().url()).pathname;
    if (url === '/') return route.fulfill({ contentType: 'text/html', body: PAGE });
    const file = path.join(WEB, decodeURIComponent(url));
    if (!fs.existsSync(file)) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: TYPES[path.extname(file)] ?? 'application/octet-stream', body: fs.readFileSync(file) });
  });
  await page.goto('http://icons.local/');
  await page.waitForFunction(() => window.ready);
  for (const { name, file } of jobs) {
    const url = await page.evaluate(([n, w, h]) => window.renderIcon(n, w, h), [name, ICON.w, ICON.h]);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
  }
  console.log(`${jobs.length} icons`);
} finally {
  await browser.close();
}
