/**
 * Terrain layer: one instanced hex tile per visible hex — own tiles, the void
 * ring, the fog-of-war vision rings and enemy tiles.
 *
 * The tile GLB has one mesh per primitive (grass top, dirt sides); each becomes
 * an InstancedMesh, so the whole map costs two draw calls. Tile categories are
 * shown through instance colors (own green,
 * enemy red, the outer vision ring darkened by fog). Void tiles (buyable ring
 * around the own tiles) keep the plain grass; only bought tiles get the own tint.
 */

import { bendable, coverGround, drape, hasRelief, setBasins } from './ground.js';
import * as THREE from 'three';
import { loadGltf } from './gltf_loader.js';
import { hexToPixel, hexCorners, parseKey } from '../../lib/hex.js';
import { capTextureSize, DEFAULT_MAX_TEXTURE_SIZE } from './model_loader.js';
import { TILE_TOP, modelUrl } from './model_rules.js';
import { harborsInView } from '../rules/harbor_rules.js';
import { worldSpaceWater } from './water_material.js';
import { QUALITY } from '../quality.js';

/** The tile follows the model variant of the device: assets/3d_high on desktop, assets/3d_low on phones. */
const TILE_URL = modelUrl('assets/3d/tiles/hex_tile.glb', QUALITY.models);

/** Terrain models exist in the high variant only; they are small enough for phones. */
const TERRAIN_DIR = 'assets/3d_high/tiles';
/** Water and fields are too flat for a visible shadow: not worth a second draw. */
const FLAT_MODEL = /^(lake|river|mouth|bridge|field)_/;
/** These replace the grass tile; forest, field and rock stand on top of it. */
const WATER_TYPES = new Set(['lake', 'river', 'bridge']);
const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);

const WHITE = new THREE.Color(0xffffff);
const COLORS = {
  neutral: WHITE,
  own: WHITE.clone().lerp(new THREE.Color(40 / 255, 200 / 255, 70 / 255), 0.5),
  // Instance colors multiply the grass texture, so the overlays need more weight than a plain tint would.
  enemy: WHITE.clone().lerp(new THREE.Color(230 / 255, 50 / 255, 50 / 255), 0.5),
};
/** Slope tiles cannot be built on: tinted like bare earth. */
const SLOPE_COLOR = new THREE.Color(0.55, 0.4, 0.28);
const FOG_COLOR = new THREE.Color(15 / 255, 15 / 255, 25 / 255);
const FOG_ALPHA = 0.72;

/** Axial hex → world position of the tile surface center. */
export function hexToWorld(q, r, y = TILE_TOP) {
  const p = hexToPixel(q, r, 1);
  return new THREE.Vector3(p.x, y, p.y);
}

export class TerrainLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} state
   * @param {{catalog?:Object<string, {waterside?:boolean}>}} [opts]  item catalog: which buildings are harbors
   */
  constructor(world, state, { catalog = {} } = {}) {
    this.world = world;
    this.state = state;
    this.catalog = catalog;
    /** @type {{geometry:THREE.BufferGeometry, material:THREE.Material}[]} */
    this._parts = [];
    /** @type {THREE.InstancedMesh[]} */
    this._meshes = [];
    /** Terrain model name → parts, null while loading or if missing. */
    this._models = new Map();
    this._hover = this._createHoverOutline();
    world.scene.add(this._hover);
    this._selection = this._createSelection();
    world.scene.add(this._selection);
    // Before every other layer: they stand on the ground as it is with the harbor basins
    for (const event of ['tiles', 'fog']) state.on(event, () => setBasins(this._harbors().keys()));
  }

  /** The harbors on the map; each stands in a basin that is open to the lakes and rivers next to it. */
  _harbors() {
    return harborsInView(this.state, this.catalog);
  }

  async init() {
    this._parts = await this._loadParts(TILE_URL);
    this.state.on('tiles', () => this.rebuild());
    this.state.on('fog', () => this.rebuild());
    this.rebuild();
  }

  async _loadParts(url) {
    const gltf = await loadGltf(url);
    capTextureSize(gltf.scene, DEFAULT_MAX_TEXTURE_SIZE);
    gltf.scene.updateMatrixWorld(true);
    const parts = [];
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const material = o.material.name.startsWith('M_Water') ? worldSpaceWater(o.material) : o.material;
      // Not baked into the geometry: exported positions are quantized integers, which would clamp.
      parts.push({ geometry: o.geometry, material, local: o.matrixWorld.clone() });
    });
    return parts;
  }

  /** Loaded parts of a terrain model; starts the download and redraws once it arrived. */
  _model(name) {
    if (!this._models.has(name)) {
      this._models.set(name, null);
      this._loadParts(`${TERRAIN_DIR}/${name}.glb`)
        .then((parts) => {
          this._models.set(name, parts);
          this.rebuild();
        })
        .catch((err) => console.warn(`[terrain] ${name} not loaded:`, err.message));
    }
    return this._models.get(name);
  }

  rebuild() {
    for (const m of this._meshes) {
      this.world.scene.remove(m);
      m.dispose();
    }
    this._meshes = [];
    const hexes = this._hexes();
    if (!hexes.length || !this._parts.length) return;

    /** model name ('' = grass tile) → instances */
    const batches = new Map();
    const add = (name, key, color, rot = 0, waterColor = color) => {
      if (!batches.has(name)) batches.set(name, []);
      batches.get(name).push({ key, color, rot, waterColor });
    };
    const harbors = this._harbors();
    const shores = new Map([...harbors.values()].flatMap((links) => [...links.shores]));
    setBasins(harbors.keys());
    const rocks = new Map(); // anchor key → color; one model covers several hexes
    for (const { key, color } of hexes) {
      const t = this.state.terrain.get(key);
      const basin = harbors.get(key)?.basin;
      if (basin && this._model(basin.variant)) {
        add(basin.variant, key, color, basin.rot, COLORS.neutral); // no seam between its water and the lake
        continue;
      }
      const shore = shores.get(key);
      if (shore && this._model(shore.variant)) {
        add(shore.variant, key, color, shore.rot);
        continue;
      }
      if (t && WATER_TYPES.has(t.type) && this._model(t.variant)) {
        add(t.variant, key, color, t.rot);
        continue;
      }
      add('', key, this.state.slopes.has(key) ? color.clone().lerp(SLOPE_COLOR, 0.55) : color);
      // Buying a tile clears its forest or field
      const tile = this.state.tiles.get(key);
      const bought = (tile && tile.type !== 'void') || this.state.neighbors.get(key)?.uid != null;
      if ((t?.type === 'field' || t?.type === 'forest') && !bought) add(t.variant, key, color, t.rot);
      if (t?.type === 'rock') rocks.set(t.anchor.join(','), color);
    }
    for (const [key, color] of rocks) {
      const t = this.state.terrain.get(key);
      if (t?.variant) add(t.variant, key, color, t.rot);
    }

    if (hasRelief()) {
      const box = new THREE.Box3();
      for (const { key } of hexes) {
        const { q, r } = parseKey(key);
        box.expandByPoint(hexToWorld(q, r, 0));
      }
      coverGround(box.min.x, box.min.z, box.max.x, box.max.z);
    }
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    const identity = new THREE.Matrix4();
    for (const [name, list] of batches) {
      const parts = name ? this._model(name) : this._parts;
      // Water lies level: its models need no finer triangles
      const bend = hasRelief() && !/^(lake|river|mouth|bridge)_/.test(name);
      for (const part of parts || []) {
        const { material } = part;
        const water = material.name.startsWith('M_Water');
        const geometry = bend ? bendable(part.geometry, part.local) : part.geometry;
        const local = bend ? identity : part.local;
        const im = new THREE.InstancedMesh(geometry, material, list.length);
        im.receiveShadow = true;
        im.castShadow = name !== '' && !FLAT_MODEL.test(name);
        list.forEach(({ key, color, rot, waterColor }, i) => {
          const { q, r } = parseKey(key);
          rotation.setFromAxisAngle(UP, (rot * Math.PI) / 3);
          matrix.compose(hexToWorld(q, r, 0), rotation, ONE).multiply(local);
          im.setMatrixAt(i, matrix);
          im.setColorAt(i, water ? waterColor : color);
        });
        im.computeBoundingSphere();
        drape(im, { shade: true, level: water });
        this.world.scene.add(im);
        this._meshes.push(im);
      }
    }

    this.world.requestRender();
  }

  /** Every hex to draw with its tint; enemy tiles win over the client-only void ring. */
  _hexes() {
    const { tiles, neighbors, fog } = this.state;
    const keys = new Set([...tiles.keys(), ...fog.inner, ...fog.ring]);
    for (const [key, n] of neighbors) if (n.uid != null) keys.add(key);
    return [...keys].map((key) => {
      const tile = tiles.get(key);
      const enemy = neighbors.get(key)?.uid != null;
      let color;
      if (enemy) color = COLORS.enemy;
      else if (!tile) color = COLORS.neutral;
      else if (tile.type === 'void') color = COLORS.neutral;
      else color = COLORS.own;
      if (fog.ring.has(key)) color = color.clone().lerp(FOG_COLOR, FOG_ALPHA);
      return { key, color };
    });
  }

  /**
   * World-space bounds, or null if the map is empty.
   * @param {{withFog?:boolean}} [opts]  false: own tiles incl. void ring; true: plus the vision rings
   */
  bounds({ withFog = false } = {}) {
    if (!this.state.tiles.size) return null;
    const box = new THREE.Box3();
    const { fog } = this.state;
    const keys = withFog ? [...this.state.tiles.keys(), ...fog.inner, ...fog.ring] : this.state.tiles.keys();
    for (const key of keys) {
      const { q, r } = parseKey(key);
      box.expandByPoint(hexToWorld(q, r, 0));
    }
    return box.expandByVector(new THREE.Vector3(1, 0, 1));
  }

  /** Show the hover outline on a hex, or hide it (null). */
  setHover(hex) {
    const enemy = hex && this.state.enemyAt(hex.q, hex.r);
    const tile = hex && this.state.getTile(hex.q, hex.r);
    this._hover.visible = !!(tile || enemy);
    if (tile || enemy) {
      this._hover.position.copy(hexToWorld(hex.q, hex.r, TILE_TOP + 0.01));
      drape(this._hover);
    }
    this.world.requestRender();
  }

  /** Highlight the hex whose overlay is open, or clear it (null). */
  setSelected(hex) {
    /** @type {{q:number,r:number}|null} highlighted hex (read by tests) */
    this.selected = hex;
    this._selection.visible = !!hex;
    if (hex) {
      this._selection.position.copy(hexToWorld(hex.q, hex.r, TILE_TOP + 0.02));
      drape(this._selection);
    }
    this.world.requestRender();
  }

  /** Selection marker: translucent accent fill with a solid inner rim. */
  _createSelection() {
    const group = new THREE.Group();
    const color = 0x58a6ff; // --accent in css/world.css
    const fill = new THREE.Mesh(
      new THREE.CircleGeometry(0.97, 6).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false }),
    );
    const rim = new THREE.Mesh(
      new THREE.RingGeometry(0.84, 0.97, 6).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    group.add(fill, rim);
    group.renderOrder = 3;
    fill.renderOrder = rim.renderOrder = 3;
    group.visible = false;
    return group;
  }

  _createHoverOutline() {
    const points = hexCorners(0, 0, 0.95).map((c) => new THREE.Vector3(c.x, 0, c.y));
    const line = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }),
    );
    line.visible = false;
    return line;
  }
}
