/**
 * Ground cover layer: the Untergrund of building tiles, drawn on top of the tile tops.
 *
 * Every own tile with a building or a tower of an era that has a cover (COVER_TEXTURES) gets one hex disc above its top. The
 * disc's vertex alpha is the cover (lib/ground_cover.js coverAt), so the grass of the tile shows through wherever the
 * cover runs out; the vertex colour darkens the band between grass and cover. The disc is not pickable: picking
 * stays on the tile surface.
 */

import * as THREE from 'three';
import { hexDisk, hexKey, parseKey } from '../../lib/hex.js';
import { COVER_TEXTURES, coverAt, discGeometry, hexCentre } from '../../lib/ground_cover.js';
import { NON_TOWER_TYPES } from '../state/map_state.js';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';

/** Above the tile top, below the hover outline and selection marker (TILE_TOP + 0.01 and + 0.02). */
const LIFT = 0.004;
/** Worn-earth tint of the band between grass and cover (linear RGB of the vertex colour). */
const DIRT_RGB = [0.48, 0.38, 0.27];
/** Hexes around a building tile that can change its cover; farther ones are too far to matter. */
const FIELD_RANGE = 3;
const RINGS = 14;

export class GroundCoverLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} state
   * @param {Record<string, {era?: string}>} catalog  building catalog (items.catalog): iid → era
   */
  constructor(world, state, catalog) {
    this.world = world;
    this.state = state;
    this.catalog = catalog;
    /** @type {THREE.Mesh[]} */
    this._meshes = [];
    /** @type {Map<string, THREE.MeshStandardMaterial>} */
    this._materials = new Map();
    this._loader = new THREE.TextureLoader();
    this._disc = discGeometry(RINGS);
    state.on('tiles', () => this.rebuild());
    this.rebuild();
  }

  /** Material of an era: the cover texture, alpha and colour from the vertices. Loaded once. */
  _material(era) {
    if (!this._materials.has(era)) {
      const map = this._loader.load(COVER_TEXTURES[era].url, () => this.world.requestRender());
      map.wrapS = THREE.RepeatWrapping;
      map.wrapT = THREE.RepeatWrapping;
      map.colorSpace = THREE.SRGBColorSpace;
      this._materials.set(era, new THREE.MeshStandardMaterial({
        map,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        roughness: 0.95,
        metalness: 0,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }));
    }
    return this._materials.get(era);
  }

  rebuild() {
    for (const m of this._meshes) {
      this.world.scene.remove(m);
      m.geometry.dispose();
    }
    this._meshes = [];

    const eras = this._buildingEras();
    for (const [key, era] of eras) {
      const { q, r } = parseKey(key);
      this._meshes.push(this._coverMesh(q, r, era, this._foreignCentres(q, r, era, eras)));
    }
    this.world.requestRender();
  }

  /** Own tiles with a building or a tower of an era that has a cover: key → era. */
  _buildingEras() {
    const eras = new Map();
    for (const [key, tile] of this.state.tiles) {
      let entry;
      if (tile.type === 'building') {
        if (!tile.iid) continue;
        entry = this.catalog[tile.iid];
      } else if (!NON_TOWER_TYPES.has(tile.type)) {
        entry = this.catalog[tile.type];   // a tower: its type is the catalog iid
      } else {
        continue;
      }
      const era = entry?.era;
      if (era && COVER_TEXTURES[era]) eras.set(key, era);
    }
    return eras;
  }

  /** Centres (game units) of the hexes around (q, r) that are not building tiles of `era`. */
  _foreignCentres(q, r, era, eras) {
    const out = [];
    for (const cell of hexDisk(q, r, FIELD_RANGE)) {
      if (eras.get(hexKey(cell.q, cell.r)) !== era) out.push(hexCentre(cell.q, cell.r));
    }
    return out;
  }

  /** The cover disc of one tile, vertex alpha and colour from the field. */
  _coverMesh(q, r, era, foreign) {
    const { positions, indices } = this._disc;
    const count = positions.length / 2;
    const centre = hexCentre(q, r);
    const repeat = COVER_TEXTURES[era].repeat;
    const pos = new Float32Array(count * 3);
    const normal = new Float32Array(count * 3);
    const color = new Float32Array(count * 4);
    const uv = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const x = positions[2 * i];
      const z = positions[2 * i + 1];
      const wx = centre.x + x;
      const wz = centre.y + z;
      pos[3 * i] = x;                     // local to the tile centre; the mesh sits at the tile
      pos[3 * i + 2] = z;
      normal[3 * i + 1] = 1;
      const { cover, band } = coverAt(wx, wz, foreign);
      for (let c = 0; c < 3; c++) color[4 * i + c] = 1 + (DIRT_RGB[c] - 1) * band;
      color[4 * i + 3] = cover;
      uv[2 * i] = wx / repeat;            // world-space UVs: the texture runs seamlessly across tiles
      uv[2 * i + 1] = wz / repeat;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 4));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));

    const mesh = new THREE.Mesh(geometry, this._material(era));
    mesh.position.copy(hexToWorld(q, r, TILE_TOP + LIFT));
    mesh.renderOrder = 1;
    mesh.receiveShadow = false;
    mesh.castShadow = false;
    mesh.raycast = () => {};              // picking stays on the tile surface
    this.world.scene.add(mesh);
    return mesh;
  }
}
