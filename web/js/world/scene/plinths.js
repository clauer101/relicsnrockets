/**
 * Footings under buildings and towers on slopes: they stand level on the
 * highest ground under them, the hexagonal plinth fills the gap below. Its
 * texture follows the era of what stands on it.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ERA_KEYS } from '../../lib/eras.js';
import { hexToPixel, parseKey } from '../../lib/hex.js';
import { NON_TOWER_TYPES } from '../state/map_state.js';
import { FOOT_RADIUS, footing, hasRelief } from './ground.js';
import { TILE_TOP } from './model_rules.js';

/** A smaller step disappears in the tile. */
const MIN_GAP = 0.03;
const TEXTURE_DIR = '/assets/sprites/plinths';
/** World units one texture repeat covers. */
const REPEAT = {
  stone: 1.4, neolithic: 1.3, bronze: 1.3, iron: 1.5, medieval: 1.4,
  renaissance: 1.2, industrial: 1.2, modern: 1.3, future: 1,
};

/**
 * Hexagonal prism with its top face at y = 0 and UVs in world units, so the
 * texture keeps its size on every height.
 */
export function plinthGeometry(height, repeat) {
  const indexed = new THREE.CylinderGeometry(FOOT_RADIUS, FOOT_RADIUS, height, 6)
    .rotateY(Math.PI / 6).translate(0, -height / 2, 0);
  const geometry = indexed.toNonIndexed();
  indexed.dispose();
  const { position, normal, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(normal.getY(i)) > 0.9) uv.setXY(i, position.getX(i) / repeat, position.getZ(i) / repeat);
    // a side of a hexagon is as long as its radius: u runs 0..1 around all six
    else uv.setXY(i, (uv.getX(i) * 6 * FOOT_RADIUS) / repeat, position.getY(i) / repeat);
  }
  return geometry;
}

export class PlinthLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} state
   * @param {{catalog?:Object<string, {era?:string}>, ownEra?:() => (string|null),
   *          simpleMaterials?:boolean}} [opts]
   *   ownEra: era of the own castle and spawnpoint tiles (they have no catalog entry);
   *   simpleMaterials: no normal maps (weak GPUs)
   */
  constructor(world, state, { catalog = {}, ownEra = () => null, simpleMaterials = false } = {}) {
    this.world = world;
    this.state = state;
    this.catalog = catalog;
    this.ownEra = ownEra;
    this.simpleMaterials = simpleMaterials;
    /** @type {Map<string, THREE.Mesh>} one merged mesh per era */
    this._meshes = new Map();
    /** @type {Map<string, THREE.Material>} */
    this._materials = new Map();
    state.on('tiles', () => this.rebuild());
    state.on('fog', () => this.rebuild());
  }

  /** One footing per building (all its hexes level) and per tower, with the era of what stands on it. */
  _groups() {
    const groups = new Map();
    const add = (id, key, era) => {
      if (!groups.has(id)) groups.set(id, { era: ERA_KEYS.includes(era) ? era : ERA_KEYS[0], cells: [] });
      groups.get(id).cells.push(parseKey(key));
    };
    const isBase = (type) => type === 'castle' || type === 'spawnpoint';
    for (const [key, t] of this.state.tiles) {
      if (t.type === 'building') add(`b:${t.iid}`, key, this.catalog[t.iid]?.era);
      else if (isBase(t.type)) add(key, key, this.ownEra());
      else if (!NON_TOWER_TYPES.has(t.type)) add(key, key, this.catalog[t.type]?.era);
    }
    for (const [key, n] of this.state.neighbors) {
      if (n.uid == null || this.state.tiles.get(key)?.type !== undefined && this.state.tiles.get(key).type !== 'void') continue;
      if (n.tile_type === 'building') add(`b:${n.uid}:${n.iid}`, key, this.catalog[n.iid]?.era);
      // the era of a foreign castle or spawnpoint is unknown: first era
      else if (isBase(n.tile_type)) add(key, key, null);
      else if (n.tile_type && !NON_TOWER_TYPES.has(n.tile_type)) add(key, key, this.catalog[n.iid ?? n.tile_type]?.era);
    }
    return groups.values();
  }

  _texture(name, color) {
    const texture = new THREE.TextureLoader().load(`${TEXTURE_DIR}/${name}.webp`, () => this.world.requestRender());
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
    if (color) texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  _material(era) {
    if (!this._materials.has(era)) {
      const material = new THREE.MeshStandardMaterial({ map: this._texture(era, true), roughness: 0.95 });
      if (era === 'future') {
        // glowing light strips instead of relief
        material.setValues({
          metalness: 0.35, roughness: 0.45, emissive: 0x33e6ff, emissiveIntensity: 1.6,
          emissiveMap: this._texture('future_emissive', false),
        });
      } else if (!this.simpleMaterials) {
        material.normalMap = this._texture(`${era}_normal`, false);
      }
      this._materials.set(era, material);
    }
    return this._materials.get(era);
  }

  rebuild() {
    for (const mesh of this._meshes.values()) {
      this.world.scene.remove(mesh);
      mesh.geometry.dispose();
    }
    this._meshes.clear();
    if (!hasRelief()) return;
    const parts = new Map();
    for (const { era, cells } of this._groups()) {
      const { top } = footing(cells);
      for (const cell of cells) {
        const gap = top - footing([cell]).bottom;
        if (gap < MIN_GAP) continue;
        const p = hexToPixel(cell.q, cell.r, 1);
        if (!parts.has(era)) parts.set(era, []);
        parts.get(era).push(plinthGeometry(gap + 0.05, REPEAT[era]).translate(p.x, TILE_TOP + top, p.y));
      }
    }
    for (const [era, geometries] of parts) {
      const mesh = new THREE.Mesh(mergeGeometries(geometries), this._material(era));
      geometries.forEach((g) => g.dispose());
      mesh.castShadow = mesh.receiveShadow = true;
      this.world.scene.add(mesh);
      this._meshes.set(era, mesh);
    }
    this.world.requestRender();
  }
}
