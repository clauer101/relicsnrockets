/**
 * Stone footings under buildings and towers on slopes: they stand level on the
 * highest ground under them, the hexagonal plinth fills the gap below.
 */

import * as THREE from 'three';
import { hexToPixel, parseKey } from '../../lib/hex.js';
import { NON_TOWER_TYPES } from '../state/map_state.js';
import { FOOT_RADIUS, footing, hasRelief } from './ground.js';
import { TILE_TOP } from './model_rules.js';

const COLOR = 0x8d8578;
/** A smaller step disappears in the tile. */
const MIN_GAP = 0.03;

export class PlinthLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} state
   */
  constructor(world, state) {
    this.world = world;
    this.state = state;
    this._mesh = null;
    this._geometry = new THREE.CylinderGeometry(FOOT_RADIUS, FOOT_RADIUS, 1, 6).rotateY(Math.PI / 6).translate(0, -0.5, 0);
    this._material = new THREE.MeshStandardMaterial({ color: COLOR, roughness: 1 });
    state.on('tiles', () => this.rebuild());
    state.on('fog', () => this.rebuild());
  }

  /** One footing per building (all its hexes level) and per tower. */
  _groups() {
    const groups = new Map();
    const add = (id, key) => {
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(parseKey(key));
    };
    for (const [key, t] of this.state.tiles) {
      if (t.type === 'building') add(`b:${t.iid}`, key);
      else if (t.type === 'castle' || t.type === 'spawnpoint' || !NON_TOWER_TYPES.has(t.type)) add(key, key);
    }
    for (const [key, n] of this.state.neighbors) {
      if (n.uid == null || this.state.tiles.get(key)?.type !== undefined && this.state.tiles.get(key).type !== 'void') continue;
      if (n.tile_type === 'building') add(`b:${n.uid}:${n.iid}`, key);
      else if (n.tile_type === 'castle' || n.tile_type === 'spawnpoint' || (n.tile_type && !NON_TOWER_TYPES.has(n.tile_type))) add(key, key);
    }
    return groups.values();
  }

  rebuild() {
    if (this._mesh) {
      this.world.scene.remove(this._mesh);
      this._mesh.dispose();
      this._mesh = null;
    }
    if (!hasRelief()) return;
    const matrices = [];
    for (const cells of this._groups()) {
      const { top } = footing(cells);
      for (const cell of cells) {
        const gap = top - footing([cell]).bottom;
        if (gap < MIN_GAP) continue;
        const p = hexToPixel(cell.q, cell.r, 1);
        matrices.push(new THREE.Matrix4().makeScale(1, gap + 0.05, 1).setPosition(p.x, TILE_TOP + top, p.y));
      }
    }
    if (!matrices.length) return;
    this._mesh = new THREE.InstancedMesh(this._geometry, this._material, matrices.length);
    matrices.forEach((m, i) => this._mesh.setMatrixAt(i, m));
    this._mesh.castShadow = this._mesh.receiveShadow = true;
    this._mesh.frustumCulled = false;
    this.world.scene.add(this._mesh);
    this.world.requestRender();
  }
}
