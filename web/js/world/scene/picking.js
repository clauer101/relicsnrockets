/**
 * Screen ↔ hex mapping for the 3D map.
 *
 * Picking raycasts onto the tile-surface plane (y = TILE_TOP) and converts the
 * hit with the same hex math as the server (pixelToHex), so tall models never
 * hide the tile under them. Projection is the inverse, used for DOM overlays.
 * All screen coordinates are CSS pixels relative to the canvas.
 */

import { groundHeight, hasRelief } from './ground.js';
import * as THREE from 'three';
import { pixelToHex, critterHexPos } from '../../lib/hex.js';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';

const _ndc = new THREE.Vector2();
const _hit = new THREE.Vector3();
const _v = new THREE.Vector3();

const onGround = (p) => p.setY(p.y + groundHeight(p.x, p.z));

export class Picker {
  /** @param {import('./world_scene.js').WorldScene} world */
  constructor(world) {
    this.world = world;
    this._raycaster = new THREE.Raycaster();
    this._plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TILE_TOP);
  }

  /** World point on the tile plane (or `lift` above it) under a canvas position, or null. */
  groundAt(x, y, lift = 0) {
    const { clientWidth: w, clientHeight: h } = this.world.renderer.domElement;
    _ndc.set((x / w) * 2 - 1, -(y / h) * 2 + 1);
    this._raycaster.setFromCamera(_ndc, this.world.camera);
    // On slopes: move the plane to the height found under the last hit (they are gentle, so this settles)
    let height = 0;
    for (let i = 0; i < (hasRelief() ? 6 : 1); i++) {
      this._plane.constant = -(TILE_TOP + lift + height);
      if (!this._raycaster.ray.intersectPlane(this._plane, _hit)) return null;
      height = (height + groundHeight(_hit.x, _hit.z)) / 2;
    }
    return _hit.clone();
  }

  /** Axial hex under a canvas position (any hex, map membership not checked). */
  hexAt(x, y) {
    const p = this.groundAt(x, y);
    return p ? pixelToHex(p.x, p.z, 1) : null;
  }

  /** Canvas position of a world point. */
  projectWorld(point) {
    _v.copy(point).project(this.world.camera);
    const { clientWidth: w, clientHeight: h } = this.world.renderer.domElement;
    return { x: (_v.x + 1) * 0.5 * w, y: (1 - _v.y) * 0.5 * h, visible: _v.z > -1 && _v.z < 1 };
  }

  /** Canvas position of a hex center on the tile surface. */
  projectHex(q, r) {
    return this.projectWorld(onGround(hexToWorld(q, r)));
  }

  /**
   * Canvas position of a point along a path (critter position for DOM effects).
   * @param {{q:number,r:number}[]} path
   * @param {number} progress  0..1 over the whole path
   * @param {{q:number,r:number}[]|null} [entry]  gate entry of the path (lib/hex.js pathEntry)
   */
  projectPathProgress(path, progress, entry = null) {
    const h = critterHexPos(path, progress, entry);
    return this.projectWorld(onGround(hexToWorld(h.q, h.r)));
  }

  /**
   * Axial bounding box of the visible ground (for neighbor fetching).
   * The fixed camera pitch guarantees all four screen corners hit the plane.
   * @returns {{q0:number, r0:number, q1:number, r1:number}|null}
   */
  visibleHexBounds(margin = 2) {
    const { clientWidth: w, clientHeight: h } = this.world.renderer.domElement;
    const hexes = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => this.hexAt(x, y));
    if (hexes.some((p) => !p)) return null;
    return {
      q0: Math.min(...hexes.map((p) => p.q)) - margin,
      r0: Math.min(...hexes.map((p) => p.r)) - margin,
      q1: Math.max(...hexes.map((p) => p.q)) + margin,
      r1: Math.max(...hexes.map((p) => p.r)) + margin,
    };
  }
}
