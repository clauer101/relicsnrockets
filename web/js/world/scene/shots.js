/**
 * Shots layer (F16): procedural projectiles (no projectile GLBs delivered yet).
 *
 * Like the 2D map, a shot sits between its tower's projectile origin and the
 * target critter's visual center at the server's `path_progress`. Shots whose
 * target is gone are hidden. Colors follow the shot type.
 */

import * as THREE from 'three';
import { hexKey } from '../../lib/hex.js';

/** shot_type → color: 0 normal, 1 slow, 2 burn, 3 splash (as in 2D). */
const SHOT_COLORS = [0xffe066, 0x7cc4ff, 0xff8a3d, 0xc77dff];
const BASE_RADIUS = 0.07;

export class ShotsLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/battle_state.js').BattleState} battle
   * @param {import('./critters.js').CrittersLayer} critters
   * @param {import('./structures.js').StructuresLayer} structures
   */
  constructor(world, battle, critters, structures) {
    this.world = world;
    this.battle = battle;
    this.critters = critters;
    this.structures = structures;
    this._geometry = new THREE.SphereGeometry(BASE_RADIUS, 10, 8);
    this._materials = SHOT_COLORS.map((color) => new THREE.MeshBasicMaterial({ color }));
    /** @type {Map<string, THREE.Mesh>} */
    this._meshes = new Map();
  }

  /** Tile key of the tower that fired a shot (from battle_setup structures). */
  towerKey(shot) {
    return hexKey(shot.origin_q, shot.origin_r);
  }

  update() {
    for (const [key, mesh] of this._meshes) {
      if (!this.battle.shots.has(key)) {
        this.world.scene.remove(mesh);
        this._meshes.delete(key);
      }
    }
    for (const [key, shot] of this.battle.shots) {
      const target = this.critters.centerOf(shot.target_cid);
      let mesh = this._meshes.get(key);
      if (!mesh) {
        mesh = new THREE.Mesh(this._geometry, this._materials[shot.shot_type] || this._materials[0]);
        mesh.scale.setScalar(shot.shot_sprite_scale || 1);
        this.world.scene.add(mesh);
        this._meshes.set(key, mesh);
      }
      mesh.visible = !!target;
      if (!target) continue;
      const origin = this.structures.projectileOrigin(this.towerKey(shot), shot.projectile_y_offset);
      mesh.position.lerpVectors(origin, target, THREE.MathUtils.clamp(shot.path_progress, 0, 1));
    }
  }

  clear() {
    for (const mesh of this._meshes.values()) this.world.scene.remove(mesh);
    this._meshes.clear();
  }

  get count() {
    return this._meshes.size;
  }
}
