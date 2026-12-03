/**
 * Terrain layer: one instanced hex tile per visible hex — own tiles, the void
 * ring, the fog-of-war vision rings and enemy tiles.
 *
 * The tile GLB has one mesh per primitive (grass top, dirt sides); each becomes
 * an InstancedMesh, so the whole map costs two draw calls. Tile categories are
 * shown through instance colors (same tints as the classic map: own green,
 * enemy red, the outer vision ring darkened by fog). Void tiles (buyable ring
 * around the own tiles) keep the plain grass; only bought tiles get the own tint.
 */

import * as THREE from 'three';
import { loadGltf } from './gltf_loader.js';
import { hexToPixel, hexCorners, parseKey } from '../../lib/hex.js';
import { capTextureSize, DEFAULT_MAX_TEXTURE_SIZE } from './model_loader.js';
import { TILE_TOP } from './model_rules.js';

const TILE_URL = '/assets/3d_high/tiles/hex_tile.glb';

const WHITE = new THREE.Color(0xffffff);
const COLORS = {
  neutral: WHITE,
  own: WHITE.clone().lerp(new THREE.Color(40 / 255, 200 / 255, 70 / 255), 0.5),
  // Instance colors multiply the grass texture, so the overlays need more weight than on the classic map.
  enemy: WHITE.clone().lerp(new THREE.Color(230 / 255, 50 / 255, 50 / 255), 0.5),
  path: new THREE.Color(0xc89a62),
};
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
   */
  constructor(world, state) {
    this.world = world;
    this.state = state;
    /** @type {{geometry:THREE.BufferGeometry, material:THREE.Material}[]} */
    this._parts = [];
    /** @type {THREE.InstancedMesh[]} */
    this._meshes = [];
    this._hover = this._createHoverOutline();
    world.scene.add(this._hover);
    this._selection = this._createSelection();
    world.scene.add(this._selection);
  }

  async init() {
    const gltf = await loadGltf(TILE_URL);
    capTextureSize(gltf.scene, DEFAULT_MAX_TEXTURE_SIZE);
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      if (o.isMesh) this._parts.push({ geometry: o.geometry.clone().applyMatrix4(o.matrixWorld), material: o.material });
    });
    this.state.on('tiles', () => this.rebuild());
    this.state.on('path', () => this.rebuild());
    this.state.on('fog', () => this.rebuild());
    this.rebuild();
  }

  rebuild() {
    for (const m of this._meshes) {
      this.world.scene.remove(m);
      m.dispose();
    }
    this._meshes = [];
    const hexes = this._hexes();
    if (!hexes.length || !this._parts.length) return;

    const matrix = new THREE.Matrix4();
    this._meshes = this._parts.map(({ geometry, material }) => {
      const im = new THREE.InstancedMesh(geometry, material, hexes.length);
      im.receiveShadow = true;
      hexes.forEach(({ key, color }, i) => {
        const { q, r } = parseKey(key);
        matrix.makeTranslation(hexToWorld(q, r, 0));
        im.setMatrixAt(i, matrix);
        im.setColorAt(i, color);
      });
      im.computeBoundingSphere();
      this.world.scene.add(im);
      return im;
    });

    this.world.requestRender();
  }

  /** Every hex to draw with its tint; enemy tiles win over the client-only void ring. */
  _hexes() {
    const { tiles, neighbors, fog } = this.state;
    const pathKeys = this.state.pathKeys();
    const keys = new Set([...tiles.keys(), ...fog.inner, ...fog.ring]);
    for (const [key, n] of neighbors) if (n.uid != null) keys.add(key);
    return [...keys].map((key) => {
      const tile = tiles.get(key);
      const enemy = neighbors.get(key)?.uid != null;
      let color;
      if (enemy) color = COLORS.enemy;
      else if (!tile) color = COLORS.neutral;
      else if (tile.type === 'void') color = COLORS.neutral;
      else if (tile.type === 'path' || pathKeys.has(key)) color = COLORS.path;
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
    }
    this.world.requestRender();
  }

  /** Highlight the hex whose overlay is open, or clear it (null). */
  setSelected(hex) {
    /** @type {{q:number,r:number}|null} highlighted hex (read by tests) */
    this.selected = hex;
    this._selection.visible = !!hex;
    if (hex) this._selection.position.copy(hexToWorld(hex.q, hex.r, TILE_TOP + 0.02));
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
