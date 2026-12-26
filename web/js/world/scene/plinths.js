/**
 * Footings under buildings and towers on slopes: they stand level on the
 * highest ground under them, a hexagonal plinth per tile, as large as the base
 * plate (the flat top of the tile), fills the gap below. Its
 * texture follows the era of what stands on it. The same stone builds the ramps
 * up to the own castle and spawnpoint (base_ramp.js).
 */

import { harborsInView } from '../rules/harbor_rules.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ERA_KEYS } from '../../lib/eras.js';
import { hexCorners, hexToPixel, parseKey } from '../../lib/hex.js';
import { NON_TOWER_TYPES } from '../state/map_state.js';
import { rampGeometry, walkProfile } from './base_ramp.js';
import { footing, groundHeight, hasRelief } from './ground.js';
import { TILE_TOP, TILE_TOP_RADIUS } from './model_rules.js';

/** A smaller step disappears in the tile. */
const MIN_GAP = 0.03;
const TEXTURE_DIR = '/assets/sprites/plinths';
/** World units one texture repeat covers. */
export const PLINTH_REPEAT = {
  stone: 1.4, neolithic: 1.3, bronze: 1.3, iron: 1.5, medieval: 1.4,
  renaissance: 1.2, industrial: 1.2, modern: 1.3, future: 1,
};

/** Lowest ground under a footing of this radius. */
export function plinthBottom(heightAt, x, z, radius = TILE_TOP_RADIUS) {
  return Math.min(heightAt(x, z), ...[1, 0.5].flatMap((f) => hexCorners(x, z, radius * f).map((c) => heightAt(c.x, c.y))));
}

/**
 * Hexagonal prism standing under (x, z) with its top face at y = 0 and UVs in
 * world units: the texture keeps its size on every height, and the overlapping
 * tops of one building's footings show the same pixels.
 */
export function plinthGeometry(height, repeat, radius = TILE_TOP_RADIUS, x = 0, z = 0) {
  const indexed = new THREE.CylinderGeometry(radius, radius, height, 6)
    .rotateY(Math.PI / 6).translate(0, -height / 2, 0);
  const geometry = indexed.toNonIndexed();
  indexed.dispose();
  const { position, normal, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(normal.getY(i)) > 0.9) uv.setXY(i, (x + position.getX(i)) / repeat, (z + position.getZ(i)) / repeat);
    // a side of a hexagon is as long as its radius: u runs 0..1 around all six
    else uv.setXY(i, (uv.getX(i) * 6 * radius) / repeat, position.getY(i) / repeat);
  }
  return geometry.translate(x, 0, z);
}

function loadTexture(name, color, onLoad) {
  const texture = new THREE.TextureLoader().load(`${TEXTURE_DIR}/${name}.webp`, onLoad);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * The stone of one era (also used by the terrain designer preview).
 * @param {string} era
 * @param {() => void} onLoad  called per texture: redraw
 * @param {boolean} [simple]  no normal maps (weak GPUs)
 */
export function createPlinthMaterial(era, onLoad, simple = false) {
  const material = new THREE.MeshStandardMaterial({ map: loadTexture(era, true, onLoad), roughness: 0.95 });
  if (era === 'future') {
    // glowing light strips instead of relief
    material.setValues({
      metalness: 0.35, roughness: 0.45, emissive: 0x33e6ff, emissiveIntensity: 1.6,
      emissiveMap: loadTexture('future_emissive', false, onLoad),
    });
  } else if (!simple) {
    material.normalMap = loadTexture(`${era}_normal`, false, onLoad);
  }
  return material;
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
    state.on('path', () => this.rebuild());
    state.on('fog', () => this.rebuild());
    state.on('gates', () => this.rebuild());
  }

  /** One footing per building (all its hexes level) and per tower, with the era of what stands on it. */
  _groups() {
    const groups = new Map();
    const add = (id, key, era) => {
      if (!groups.has(id)) groups.set(id, { era: ERA_KEYS.includes(era) ? era : ERA_KEYS[0], cells: [] });
      groups.get(id).cells.push(parseKey(key));
    };
    const harbors = harborsInView(this.state, this.catalog); // these stand in their basin
    const isBase = (type) => type === 'castle' || type === 'spawnpoint';
    for (const [key, t] of this.state.tiles) {
      if (t.type === 'building') { if (!harbors.has(key)) add(`b:${t.iid}`, key, this.catalog[t.iid]?.era); }
      else if (isBase(t.type)) { if (!this.state.gated.has(key)) add(key, key, this.ownEra()); }
      else if (!NON_TOWER_TYPES.has(t.type)) add(key, key, this.catalog[t.type]?.era);
    }
    for (const [key, n] of this.state.neighbors) {
      if (n.uid == null || this.state.tiles.get(key)?.type !== undefined && this.state.tiles.get(key).type !== 'void') continue;
      if (n.tile_type === 'building') { if (!harbors.has(key)) add(`b:${n.uid}:${n.iid}`, key, this.catalog[n.iid]?.era); }
      // the era of a foreign castle or spawnpoint is unknown: first era
      else if (isBase(n.tile_type)) { if (!this.state.gated.has(key)) add(key, key, null); }
      else if (n.tile_type && !NON_TOWER_TYPES.has(n.tile_type)) add(key, key, this.catalog[n.iid ?? n.tile_type]?.era);
    }
    return groups.values();
  }

  _material(era) {
    if (!this._materials.has(era)) {
      this._materials.set(era, createPlinthMaterial(era, () => this.world.requestRender(), this.simpleMaterials));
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
        const p = hexToPixel(cell.q, cell.r, 1);
        const gap = top - plinthBottom(groundHeight, p.x, p.y);
        if (gap < MIN_GAP) continue;
        if (!parts.has(era)) parts.set(era, []);
        parts.get(era).push(plinthGeometry(gap + 0.05, PLINTH_REPEAT[era], TILE_TOP_RADIUS, p.x, p.y).translate(0, TILE_TOP + top, 0));
      }
    }
    for (const end of walkProfile(this.state.path, this.state.tiles, this.state.gated).ends) {
      if (!end.ramp) continue;
      const own = end.tile.type === 'building' ? this.catalog[end.tile.iid]?.era : this.ownEra();
      const era = ERA_KEYS.includes(own) ? own : ERA_KEYS[0];
      if (!parts.has(era)) parts.set(era, []);
      parts.get(era).push(rampGeometry(end, PLINTH_REPEAT[era]));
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
