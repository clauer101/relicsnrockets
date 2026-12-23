/**
 * 3D preview of a part of the world with the real tile models and the game
 * camera (40° FOV, 55° pitch). Missing models show as colored placeholders.
 */

import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { gltfLoader, initGltfLoader } from '/js/world/scene/gltf_loader.js';
import { hexDisk, hexToPixel } from '../../js/lib/hex.js';
import { COLORS } from './render2d.js';

const TILE_DIR = '/assets/3d_high/tiles';
const TILE_TOP = 0.3;
const WATER_TYPES = new Set(['lake', 'river', 'bridge']);

export class Preview3D {
  constructor(container, { onStatus } = {}) {
    this.container = container;
    this.onStatus = onStatus;
    this.models = new Map(); // name -> Promise<parts|null>
    this.group = null;
    this.radius = 12;
    this._token = 0;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    initGltfLoader(renderer, { transcoderPath: 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/basis/' });
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1b2430);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 300);
    this.controls = new MapControls(this.camera, renderer.domElement);
    this.controls.enableRotate = false;
    this.controls.screenSpacePanning = false;
    this.controls.zoomToCursor = true;
    this.controls.minDistance = 3;
    this.controls.maxDistance = 70;
    this.controls.addEventListener('change', () => this.render());

    this.scene.add(new THREE.HemisphereLight(0xdfefff, 0x3a3020, 1.2));
    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    Object.assign(this.sun.shadow.camera, { left: -25, right: 25, top: 25, bottom: -25, near: 1, far: 80 });
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);

    new ResizeObserver(() => this._resize()).observe(container);
  }

  setFreeCamera(free) {
    this.controls.enableRotate = free;
  }

  _resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  _load(name) {
    if (!this.models.has(name)) {
      this.models.set(name, new Promise((resolve) => {
        gltfLoader.load(`${TILE_DIR}/${name}.glb`, (gltf) => {
          gltf.scene.updateMatrixWorld(true);
          const parts = [];
          gltf.scene.traverse((o) => {
            if (!o.isMesh) return;
            const material = o.material.name.startsWith('M_Water') ? worldSpaceWater(o.material) : o.material;
            // Not baked into the geometry: the exported positions are quantized integers, which would clamp.
            parts.push({ geometry: o.geometry, material, local: o.matrixWorld.clone() });
          });
          resolve(parts);
        }, undefined, () => resolve(null));
      }));
    }
    return this.models.get(name);
  }

  /** Aim the camera at a hex. */
  lookAt({ q, r }, distance = 16) {
    const p = hexToPixel(q, r, 1);
    const pitch = THREE.MathUtils.degToRad(55);
    this.controls.target.set(p.x, 0, p.y);
    this.camera.position.set(p.x, Math.sin(pitch) * distance, p.y + Math.cos(pitch) * distance);
    this.controls.update();
  }

  async show(world, focus) {
    const token = ++this._token;
    const placements = new Map(); // model name -> [{q, r, rot, y}]
    const place = (name, q, r, rot = 0) => {
      if (!placements.has(name)) placements.set(name, []);
      placements.get(name).push({ q, r, rot });
    };
    const anchors = new Set();
    for (const { q, r } of hexDisk(focus.q, focus.r, this.radius)) {
      if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) > world.params.radius) continue;
      const t = world.tiles.get(`${q},${r}`);
      if (t && WATER_TYPES.has(t.type)) {
        place(t.variant, q, r, t.rot);
        continue;
      }
      place('hex_tile', q, r);
      if (t?.type === 'forest' || t?.type === 'field') place(t.variant, q, r, t.rot);
      if (t?.type === 'rock') anchors.add(t.anchor.join(','));
    }
    for (const key of anchors) {
      const t = world.tiles.get(key);
      if (t?.variant) place(t.variant, ...key.split(',').map(Number), t.rot);
    }

    const names = [...placements.keys()];
    const loaded = await Promise.all(names.map((n) => this._load(n)));
    if (token !== this._token) return;

    if (this.group) {
      this.scene.remove(this.group);
      this.group.traverse((o) => o.isInstancedMesh && o.dispose());
    }
    this.group = new THREE.Group();
    const missing = [];
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const one = new THREE.Vector3(1, 1, 1);
    names.forEach((name, n) => {
      let parts = loaded[n];
      if (!parts) {
        missing.push(name);
        parts = [placeholder(name)];
      }
      const list = placements.get(name);
      for (const { geometry, material, local } of parts) {
        const mesh = new THREE.InstancedMesh(geometry, material, list.length);
        mesh.castShadow = mesh.receiveShadow = true;
        list.forEach(({ q, r, rot }, i) => {
          const p = hexToPixel(q, r, 1);
          rotation.setFromAxisAngle(up, (rot * Math.PI) / 3);
          matrix.compose(new THREE.Vector3(p.x, 0, p.y), rotation, one);
          if (local) matrix.multiply(local);
          mesh.setMatrixAt(i, matrix);
        });
        mesh.computeBoundingSphere();
        this.group.add(mesh);
      }
    });
    this.scene.add(this.group);

    const c = hexToPixel(focus.q, focus.r, 1);
    this.sun.target.position.set(c.x, 0, c.y);
    this.sun.position.set(c.x + 12, 22, c.y + 8);
    this.render();
    // Textures of external images may arrive after the geometry.
    setTimeout(() => this.render(), 400);
    this.onStatus?.(missing.length ? `Missing models (placeholders): ${missing.join(', ')}` : '');
  }
}

const placeholders = new Map();

function placeholder(name) {
  const type = name.split('_')[0];
  const color = COLORS[type] ?? (type === 'mouth' ? COLORS.river : COLORS.grass);
  if (!placeholders.has(color)) {
    const overlay = ['forest', 'field', 'rock'].includes(type);
    const geometry = new THREE.CylinderGeometry(overlay ? 0.6 : 0.97, overlay ? 0.6 : 0.97, overlay ? 0.2 : TILE_TOP, 6)
      .rotateY(Math.PI / 6)
      .translate(0, overlay ? TILE_TOP + 0.1 : TILE_TOP / 2, 0);
    placeholders.set(color, { geometry, material: new THREE.MeshStandardMaterial({ color }) });
  }
  return placeholders.get(color);
}

/**
 * Water texture coordinates from the world position, so the pattern continues
 * across tiles and does not turn with the tile rotation.
 */
function worldSpaceWater(source) {
  const material = source.clone();
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      #ifdef USE_MAP
        vec4 waterPos = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          waterPos = instanceMatrix * waterPos; // includes the model's own transform
        #endif
        vMapUv = (modelMatrix * waterPos).xz / 3.2;
      #endif`);
  };
  material.customProgramCacheKey = () => 'world-water';
  return material;
}
