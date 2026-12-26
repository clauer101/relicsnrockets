/**
 * 3D preview of a part of the world with the real tile models and the game
 * camera (40° FOV, 55° pitch). Missing models show as colored placeholders.
 */

import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { gltfLoader, initGltfLoader } from '/js/world/scene/gltf_loader.js';
import { hexCorners, hexDisk, hexDistance, hexToPixel } from '../../js/lib/hex.js';
import { DebugOverlay } from '../../js/world/dev/debug_overlay.js';
import { QUALITY } from '../../js/world/quality.js';
import { worldSpaceWater } from '../../js/world/scene/water_material.js';
import { COLORS } from './render2d.js';
import { HeightDrape, refineGeometry } from './drape.js';
import { createHeightField, steepestHexes, HEIGHT_DEFAULTS } from './heightfield.js';
import { layoutTown } from './town.js';
import { wallLayoutFor } from '../../js/world/rules/wall_rules.js';
import {
  WALL_SCALE, clipWallMaterial, flankMatrix, gateFlanks, gateLength, gateSpec, stretchGate, wallClipPlanes, wallMatrix,
} from '../../js/world/scene/wall_geometry.js';
import { buildTerraces, clearSlopes, terraceField } from './terraces.js';
import { createPlinthMaterial, plinthBottom, plinthGeometry, PLINTH_REPEAT } from '../../js/world/scene/plinths.js';
import { FOOT_RADIUS } from '../../js/world/scene/ground.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { trimPlates } from '../../js/world/scene/plates.js';
import { normalizeTransform, TILE_TOP_RADIUS } from '../../js/world/scene/model_rules.js';
import { buildingFit, cellsCenter } from '../../js/world/rules/placement_rules.js';
import { convexHull, footprintSamples, restOnGround, tiltSeat } from './seating.js';

const TILE_DIR = '/assets/3d_high/tiles';
const TILE_TOP = 0.3;
const WATER_TYPES = new Set(['lake', 'river', 'bridge']);
/** Water hexes are level (see heightfield.js): their models need no finer triangles. */
const LEVEL_MODEL = /^(lake|river|mouth|bridge)_/;
/** Slope tiles cannot be built on: tinted like bare earth, as in the game. */
const SLOPE_TINT = new THREE.Color(0.75, 0.66, 0.55);
const NO_TINT = new THREE.Color(1, 1, 1);
/** Placed on free land to check how buildings sit on slopes. */
const SAMPLES = [
  'buildings/base_camp', 'buildings/fire_place', 'towers/basic_tower', 'buildings/guild',
  'towers/arrow_tower', 'buildings/temple', 'buildings/cathedral', 'buildings/factory',
];

export class Preview3D {
  constructor(container, { onStatus } = {}) {
    this.container = container;
    this.onStatus = onStatus;
    this.models = new Map(); // name -> Promise<parts|null>
    /** Model name -> axial offsets of its footprint (from the server's catalog). */
    this.footprints = new Map();
    /** Model name -> era, for the plinth texture (from the server's catalog). */
    this.eras = new Map();
    this.eraMaterials = new Map();
    /** terrain.slopes_buildable of game.yaml */
    this.slopesBuildable = true;
    /** Show the floor of every hex as a number (terraces only). */
    this.showLevels = false;
    this.labelPlane = new THREE.PlaneGeometry(1.2, 1.2).rotateX(-Math.PI / 2);
    this.labelMaterials = new Map();
    this.group = null;
    this.radius = 12;
    this._token = 0;
    this.drape = new HeightDrape();
    this.height = { ...HEIGHT_DEFAULTS };
    /** What is built for the preview: 'town', 'slopes' (a few test buildings) or 'none'. */
    this.layout = 'town';
    /** Wall model around the preview town ('' = none). */
    this.wall = 'city_walls';
    this.wallModels = new Map(); // model name -> Promise<parts|null>
    /** How buildings sit on slopes: 'drape' (bent), 'tilt' or 'level' (on a plinth). */
    this.seating = 'level';
    this.plinths = new Map(); // model name -> {outline, geometry}
    this.plinthMaterial = new THREE.MeshStandardMaterial({ color: 0x8d8578 });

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
    this.controls.maxPolarAngle = (80 * Math.PI) / 180; // never below the ground
    this.controls.addEventListener('change', () => this.render());

    this.scene.add(new THREE.HemisphereLight(0xdfefff, 0x3a3020, 1.2));
    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(QUALITY.models === 'low' ? 2048 : 4096);
    Object.assign(this.sun.shadow.camera, { left: -25, right: 25, top: 25, bottom: -25, near: 1, far: 80 });
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);

    new ResizeObserver(() => this._resize()).observe(container);
    this._frameTimes = [];
    new DebugOverlay(this); // the runtime statistics of the game (toggle with ` or F9)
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
    this._frameTimes.push(performance.now());
  }

  /** Render statistics for the debug overlay, as WorldScene.stats() reports them. */
  stats() {
    const { render, memory } = this.renderer.info;
    const since = performance.now() - 1000;
    this._frameTimes = this._frameTimes.filter((t) => t > since);
    const parts = { instanced: 0, mesh: 0 };
    this.scene.traverseVisible((o) => {
      if (o.isInstancedMesh) parts.instanced += o.count > 0 ? 1 : 0;
      else if (o.isMesh) parts.mesh++;
    });
    return {
      fps: this._frameTimes.length, // frames drawn in the last second: rendering is on demand
      calls: render.calls,
      triangles: render.triangles,
      geometries: memory.geometries,
      textures: memory.textures,
      pixelRatio: this.renderer.getPixelRatio(),
      shadows: this.renderer.shadowMap.enabled,
      // Camera distance to the look-at point (smaller = closer), with the limits of the controls
      zoom: {
        distance: this.camera.position.distanceTo(this.controls.target),
        min: this.controls.minDistance,
        max: this.controls.maxDistance,
      },
      parts,
    };
  }

  _load(name) {
    if (!this.models.has(name)) {
      // Phones get the light building models, as in the game: the high ones of a whole town exceed their memory
      const variant = QUALITY.models === 'low' ? '3d_low' : '3d_high';
      const url = name.includes('/') ? `/assets/${variant}/${name}.glb` : `${TILE_DIR}/${name}.glb`;
      this.models.set(name, new Promise((resolve) => {
        gltfLoader.load(url, (gltf) => {
          gltf.scene.updateMatrixWorld(true);
          const parts = [];
          gltf.scene.traverse((o) => {
            if (!o.isMesh) return;
            const material = o.material.name.startsWith('M_Water') ? worldSpaceWater(o.material) : o.material;
            // Not baked into the geometry: the exported positions are quantized integers, which would clamp.
            parts.push({ geometry: o.geometry, material, local: o.matrixWorld.clone() });
          });
          if (name.startsWith('buildings/')) fitToFootprint(parts, this._offsets(name));
          else if (name.includes('/')) fitToHex(parts);
          resolve(LEVEL_MODEL.test(name)
            ? parts
            : parts.map(({ geometry, material, local }) => ({ geometry: refineGeometry(geometry, local), material })));
        }, undefined, () => resolve(null));
      }));
    }
    return this.models.get(name);
  }

  _offsets(name) {
    return (this.footprints.get(name) ?? [[0, 0]]).map(([dq, dr]) => ({ dq, dr }));
  }

  /** World position a model anchored at (q, r) is centered on: the middle of its footprint. */
  _center(name, q, r) {
    const { x, z } = cellsCenter(this._offsets(name).map(({ dq, dr }) => ({ q: q + dq, r: r + dr })));
    return { x, y: z };
  }

  /** A wall model as delivered, only scaled to the hex: walls are not fitted to a box. */
  _loadWall(name, { refine = true } = {}) {
    if (!this.wallModels.has(name)) {
      const url = `/assets/${QUALITY.models === 'low' ? '3d_low' : '3d_high'}/buildings/${name}.glb`;
      this.wallModels.set(name, new Promise((resolve) => {
        gltfLoader.load(url, (gltf) => {
          gltf.scene.updateMatrixWorld(true);
          const scale = new THREE.Matrix4().makeScale(WALL_SCALE, WALL_SCALE, WALL_SCALE);
          const parts = [];
          gltf.scene.traverse((o) => {
            if (!o.isMesh) return;
            const matrix = scale.clone().multiply(o.matrixWorld);
            const geometry = refine ? refineGeometry(o.geometry, matrix) : o.geometry.clone().applyMatrix4(matrix);
            geometry.morphAttributes = {};
            parts.push({ geometry, material: o.material });
          });
          resolve(parts);
        }, undefined, () => resolve(null));
      }));
    }
    return this.wallModels.get(name);
  }

  /** One piece per edge of the outline and the gates, as around an empire in the game. */
  async _wallBatches({ pieces, gates }) {
    if (!pieces.length) return [];
    const [normal, flip] = await Promise.all([this._loadWall(this.wall), this._loadWall(`${this.wall}_flip`)]);
    if (!normal) return [];
    const variants = new Map();
    for (const piece of pieces) {
      const clipped = piece.clip && flip;
      const key = clipped ? `${piece.minus}/${piece.plus}` : 'normal';
      if (!variants.has(key)) {
        variants.set(key, { parts: clipped ? flip : normal, planes: clipped ? wallClipPlanes(piece) : null, matrices: [] });
      }
      variants.get(key).matrices.push(wallMatrix(piece));
    }
    return [...variants.values(), ...await this._gateBatches(gates, flip ?? normal)];
  }

  /** The city gates of the wall, each fitted to its opening and filled up with the wall model. */
  async _gateBatches(gates, wall) {
    const spec = gateSpec(this.wall);
    const gate = spec && gates.length ? await this._loadWall(`${this.wall}_gate`, { refine: false }) : null;
    if (!gate) return [];
    return gates.flatMap((opening) => {
      const length = gateLength(opening, spec);
      const parts = gate.map(({ geometry, material }) => ({
        geometry: refineGeometry(stretchGate(geometry.clone(), length, spec), new THREE.Matrix4()),
        material,
      }));
      return [
        { parts, planes: null, matrices: [wallMatrix(opening)] },
        ...gateFlanks(length, spec).map(({ offset, planes }) => ({ parts: wall, planes, matrices: [flankMatrix(opening, offset)] })),
      ];
    });
  }

  _addWalls(batches) {
    for (const { parts, planes, matrices } of batches) {
      for (const { geometry, material } of parts) {
        const own = material.clone(); // per show(): the clip planes belong to this variant
        if (planes) clipWallMaterial(own, planes);
        this.drape.patch(own);
        const mesh = new THREE.InstancedMesh(geometry, own, matrices.length);
        matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
        mesh.customDepthMaterial = this.drape.depthMaterial;
        mesh.frustumCulled = false;
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.userData.ownMaterial = true;
        this.group.add(mesh);
      }
    }
  }

  /** Aim the camera at a hex. */
  lookAt({ q, r }, distance = 16) {
    const p = hexToPixel(q, r, 1);
    const pitch = THREE.MathUtils.degToRad(55);
    this.controls.target.set(p.x, 0, p.y);
    this.camera.position.set(p.x, Math.sin(pitch) * distance, p.y + Math.cos(pitch) * distance);
    this.controls.update();
  }

  /** Buildings that keep their shape: tilted with the ground or level, on a plinth either way. */
  _addRigid(name, parts, list, heightAt) {
    if (!this.plinths.has(name)) this.plinths.set(name, plinthOf(parts));
    const plinth = this.plinths.get(name);
    const up = new THREE.Vector3(0, 1, 0);
    const one = new THREE.Vector3(1, 1, 1);
    const toFloor = new THREE.Matrix4().makeTranslation(0, -TILE_TOP, 0);
    const matrices = [];
    const plinthMatrices = [];
    const shades = [];
    const footings = []; // textured hex plinths, as the game draws them
    const era = this.eras.get(name) ?? 'stone';
    for (const { q, r, rot } of list) {
      const p = this._center(name, q, r);
      const turn = new THREE.Quaternion().setFromAxisAngle(up, (rot * Math.PI) / 3);
      let height;
      if (this.seating === 'tilt') {
        const reach = Math.max(0.8, ...plinth.outline.map(([x, z]) => Math.hypot(x, z) * 0.7));
        const seat = tiltSeat(heightAt, p.x, p.y, reach);
        const normal = new THREE.Vector3(-seat.slopeX, 1, -seat.slopeZ).normalize();
        turn.premultiply(new THREE.Quaternion().setFromUnitVectors(up, normal));
        // The ground is curved, the floor is not: lift it over the highest bulge
        const rest = restOnGround(heightAt, footprintSamples(plinth.outline).map(([x, z]) => {
          const v = new THREE.Vector3(x, 0, z).applyQuaternion(turn);
          return [p.x + v.x, v.y, p.y + v.z];
        }));
        height = rest.lift + 0.02;
        plinthMatrices.push(new THREE.Matrix4().compose(
          new THREE.Vector3(p.x, TILE_TOP + height, p.y), turn,
          new THREE.Vector3(1, rest.depth + 0.07, 1),
        ));
      } else {
        // Level, on the highest ground under its hexes, one hexagonal footing per hex
        const cells = this._offsets(name).map(({ dq, dr }) => hexToPixel(q + dq, r + dr, 1));
        height = Math.max(...cells.flatMap((c) => [c, ...hexCorners(c.x, c.y, FOOT_RADIUS)].map((s) => heightAt(s.x, s.y))));
        for (const c of cells) {
          const gap = height - plinthBottom(heightAt, c.x, c.y);
          if (gap >= 0.03) {
            footings.push(plinthGeometry(gap + 0.05, PLINTH_REPEAT[era], TILE_TOP_RADIUS, c.x, c.y).translate(0, TILE_TOP + height, 0));
          }
        }
      }
      // Rotate around the floor of the model, not around the world's zero level
      matrices.push(new THREE.Matrix4()
        .compose(new THREE.Vector3(p.x, TILE_TOP + height, p.y), turn, one)
        .multiply(toFloor));
      // Same brightening with height as the draped ground
      shades.push(new THREE.Color().setScalar(0.85 + 0.3 * THREE.MathUtils.clamp(height, 0, 1.5)));
    }
    const add = (geometry, material, transforms) => {
      const mesh = new THREE.InstancedMesh(geometry, material, transforms.length);
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      transforms.forEach((m, i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, shades[i]);
      });
      this.group.add(mesh);
    };
    for (const { geometry, material } of parts) add(geometry, material, matrices);
    if (plinthMatrices.length) add(plinth.geometry, this.plinthMaterial, plinthMatrices);
    if (footings.length) {
      if (!this.eraMaterials.has(era)) this.eraMaterials.set(era, createPlinthMaterial(era, () => this.render()));
      const mesh = new THREE.Mesh(mergeGeometries(footings), this.eraMaterials.get(era));
      for (const geometry of footings) geometry.dispose();
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.ownGeometry = true;
      this.group.add(mesh);
    }
  }

  /** Floors and slopes of the whole world; kept until world or parameters change. */
  _terraces(world) {
    const key = JSON.stringify([this.height.wavelength, this.height.shore, this.height.density]);
    if (this._built?.world !== world || this._built.key !== key) {
      this._built = { world, key, terraces: buildTerraces(world, this.height) };
    }
    return this._built.terraces;
  }

  /** Floor numbers lying on the hexes; a slope shows the floors it joins. Always drawn on top. */
  _addLevels({ levels }, slopes, heightAt, focus, radius) {
    const floors = new Map(levels.map(([q, r, floor]) => [`${q},${r}`, floor]));
    const floorOf = (q, r) => floors.get(`${q},${r}`) ?? 0;
    const labels = new Map(); // text -> positions
    for (const { q, r } of hexDisk(focus.q, focus.r, this.radius)) {
      if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) > radius) continue;
      let text = String(floorOf(q, r));
      if (slopes.has(`${q},${r}`)) {
        const lowest = Math.min(...hexDisk(q, r, 1).map((h) => floorOf(h.q, h.r)));
        text = `${lowest}-${text}`;
      }
      const p = hexToPixel(q, r, 1);
      if (!labels.has(text)) labels.set(text, []);
      labels.get(text).push(new THREE.Matrix4().makeTranslation(p.x, TILE_TOP + heightAt(p.x, p.y) + 0.05, p.y));
    }
    for (const [text, matrices] of labels) {
      const mesh = new THREE.InstancedMesh(this.labelPlane, this._labelMaterial(text), matrices.length);
      matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.frustumCulled = false;
      mesh.renderOrder = 10;
      this.group.add(mesh);
    }
  }

  _labelMaterial(text) {
    if (!this.labelMaterials.has(text)) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 128;
      const g = canvas.getContext('2d');
      g.font = `bold ${text.length > 1 ? 60 : 100}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineWidth = 10;
      g.strokeStyle = '#000';
      g.strokeText(text, 64, 68);
      g.fillStyle = '#fff';
      g.fillText(text, 64, 68);
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      this.labelMaterials.set(text, new THREE.MeshBasicMaterial({ map, transparent: true, depthTest: false }));
    }
    return this.labelMaterials.get(text);
  }

  async show(world, focus) {
    const token = ++this._token;
    const placements = new Map(); // model name -> [{q, r, rot, y}]
    const place = (name, q, r, rot = 0) => {
      if (!placements.has(name)) placements.set(name, []);
      placements.get(name).push({ q, r, rot });
    };
    const anchors = new Set();
    const terraces = this.height.style === 'terraces' ? this._terraces(world) : null;
    const slopes = new Set((terraces?.slopes ?? []).map(([q, r]) => `${q},${r}`));
    const tiles = terraces ? clearSlopes(world.tiles, terraces.slopes) : world.tiles; // slopes are bare
    const closed = this.slopesBuildable ? new Set() : slopes; // where nothing may stand
    const blocked = (q, r) => {
      const type = tiles.get(`${q},${r}`)?.type;
      return WATER_TYPES.has(type) || type === 'rock' || closed.has(`${q},${r}`)
        || Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) > world.params.radius;
    };
    const town = this.layout === 'town' ? layoutTown(focus, blocked, this.footprints) : [];
    // Building on forest or field clears it, as buying the tile does in the game
    const built = new Set(town.flatMap(({ cells }) => cells.map(({ q, r }) => `${q},${r}`)));
    // The walled land: all ownable hexes within reach of the town; owned land is cleared
    const reach = town.length ? Math.max(...town.flatMap(({ cells }) => cells.map((c) => hexDistance(c, focus)))) : 4;
    const owned = new Map(!this.wall ? [] : hexDisk(focus.q, focus.r, reach)
      .filter(({ q, r }) => {
        const type = tiles.get(`${q},${r}`)?.type;
        return !WATER_TYPES.has(type) && type !== 'rock'
          && Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= world.params.radius;
      })
      .map(({ q, r }) => [`${q},${r}`, { type: 'empty' }]));
    for (const key of owned.keys()) built.add(key);
    for (const { q, r } of hexDisk(focus.q, focus.r, this.radius)) {
      if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) > world.params.radius) continue;
      const t = tiles.get(`${q},${r}`);
      if (t && WATER_TYPES.has(t.type)) {
        place(t.variant, q, r, t.rot);
        continue;
      }
      place('hex_tile', q, r);
      if ((t?.type === 'forest' || t?.type === 'field') && !built.has(`${q},${r}`)) place(t.variant, q, r, t.rot);
      if (t?.type === 'rock') anchors.add(t.anchor.join(','));
    }
    for (const key of anchors) {
      const t = tiles.get(key);
      if (t?.variant) place(t.variant, ...key.split(',').map(Number), t.rot);
    }

    const heightAt = terraces
      ? terraceField(terraces, this.height.amplitude)
      : createHeightField(world, this.height);
    for (const { q, r, model } of town) place(model, q, r);
    if (this.layout === 'slopes') {
      // On the steepest free hexes around the focus, where buildings are tested hardest
      // Terraces: on the slopes, or next to them if nothing may stand there
      const free = hexDisk(focus.q, focus.r, 8).filter(({ q, r }) => !tiles.has(`${q},${r}`)
        && !closed.has(`${q},${r}`)
        && (!terraces || hexDisk(q, r, this.slopesBuildable ? 0 : 1).some((h) => slopes.has(`${h.q},${h.r}`))));
      const taken = new Set();
      let n = 0;
      for (const { q, r } of steepestHexes(heightAt, free, 16)) {
        const model = SAMPLES[n % SAMPLES.length];
        const cells = this._offsets(model).map(({ dq, dr }) => `${q + dq},${r + dr}`);
        if (cells.some((c) => taken.has(c))) continue;
        for (const c of cells) taken.add(c);
        place(model, q, r);
        n++;
      }
    }

    const names = [...placements.keys()];
    const loaded = await Promise.all(names.map((n) => this._load(n)));
    const walls = await this._wallBatches(wallLayoutFor(owned, tiles));
    if (token !== this._token) return;

    if (this.group) {
      this.scene.remove(this.group);
      this.group.traverse((o) => {
        if (o.isInstancedMesh) o.dispose();
        if (o.userData.ownGeometry) o.geometry.dispose();
        if (o.userData.ownMaterial) o.material.dispose();
      });
    }
    this.group = new THREE.Group();
    const missing = [];
    const c = hexToPixel(focus.q, focus.r, 1);
    const extent = (this.radius + 3) * Math.sqrt(3);
    this.drape.update(heightAt, c.x, c.y, extent);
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
      if (name.includes('/') && this.seating !== 'drape' && loaded[n]) {
        this._addRigid(name, parts, list, heightAt);
        return;
      }
      for (const { geometry, material, local } of parts) {
        const mesh = new THREE.InstancedMesh(geometry, this.drape.material(material), list.length);
        mesh.customDepthMaterial = this.drape.depthMaterial;
        mesh.frustumCulled = false; // bounds do not include the lift
        mesh.castShadow = mesh.receiveShadow = true;
        list.forEach(({ q, r, rot }, i) => {
          const p = this._center(name, q, r);
          rotation.setFromAxisAngle(up, (rot * Math.PI) / 3);
          matrix.compose(new THREE.Vector3(p.x, 0, p.y), rotation, one);
          if (local) matrix.multiply(local);
          mesh.setMatrixAt(i, matrix);
          if (name === 'hex_tile') mesh.setColorAt(i, closed.has(`${q},${r}`) ? SLOPE_TINT : NO_TINT);
        });
        this.group.add(mesh);
      }
    });
    this._addWalls(walls);
    if (this.showLevels && terraces) this._addLevels(terraces, slopes, heightAt, focus, world.params.radius);
    this.scene.add(this.group);

    this.sun.target.position.set(c.x, 0, c.y);
    this.sun.position.set(c.x + 18, 14, c.y + 8); // low enough that slopes show
    this.render();
    // Textures of external images may arrive after the geometry.
    setTimeout(() => this.render(), 400);
    this.onStatus?.(missing.length ? `Missing models (placeholders): ${missing.join(', ')}` : '');
  }
}

/** Place a building on the tile grid, with its base plates cut to the tile tops, as the game does. */
function fitToFootprint(parts, offsets) {
  const box = modelBox(parts);
  trimPlates(parts.map(({ geometry, local }) => ({ geometry, matrix: local })), offsets);
  const { scale: k, offset } = normalizeTransform('building', { min: box.min.toArray(), max: box.max.toArray() },
    { fit: buildingFit(offsets) });
  const fit = new THREE.Matrix4().makeScale(k, k, k).setPosition(offset[0], TILE_TOP + offset[1], offset[2]);
  for (const part of parts) part.local.premultiply(fit);
}

/** Center a tower model on its hex, standing on the tile and filling most of it. */
function fitToHex(parts) {
  fitModel(parts, (size) => 1.6 / Math.max(size.x, size.z));
}

function modelBox(parts) {
  const box = new THREE.Box3();
  const point = new THREE.Vector3();
  for (const { geometry, local } of parts) {
    geometry.morphAttributes = {}; // not played here, and they would widen the bounding box
    // Vertex by vertex: the box of a rotated part's box is too large, and the model would float
    const position = geometry.attributes.position;
    for (let i = 0; i < position.count; i++) box.expandByPoint(point.fromBufferAttribute(position, i).applyMatrix4(local));
  }
  return box;
}

function fitModel(parts, scaleFor) {
  const box = modelBox(parts);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const k = scaleFor(size);
  const fit = new THREE.Matrix4().makeScale(k, k, k).setPosition(-center.x * k, TILE_TOP - box.min.y * k, -center.z * k);
  for (const part of parts) part.local.premultiply(fit);
}

/** Prism of height 1 below y=0 with the outline of the model's base. */
function plinthOf(parts) {
  const bottom = [];
  for (const { geometry } of parts) {
    const position = geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      if (position.getY(i) < TILE_TOP + 0.08) bottom.push([position.getX(i), position.getZ(i)]);
    }
  }
  let outline = convexHull(bottom);
  // A model standing on a single tip has no base area: use a small square
  if (outline.length < 3) outline = [[-0.3, -0.3], [0.3, -0.3], [0.3, 0.3], [-0.3, 0.3]];
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false })
    .rotateX(-Math.PI / 2)
    .translate(0, -1, 0);
  return { outline, geometry };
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
