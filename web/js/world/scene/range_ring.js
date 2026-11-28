/**
 * Tower range preview on the ground (F9). Radius is in hex units as sent by the
 * server (1 = distance between adjacent tile centers = √3 world units).
 */

import * as THREE from 'three';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';

const HEX_UNIT = Math.sqrt(3);
const EDGE_WIDTH = 0.06;

export class RangeRing {
  /** @param {import('./world_scene.js').WorldScene} world */
  constructor(world) {
    this.world = world;
    /** @type {{q:number, r:number, radius:number}|null} */
    this.current = null;
    this.group = new THREE.Group();
    const common = { color: 0x7cc4ff, transparent: true, depthWrite: false, side: THREE.DoubleSide };
    this._fill = new THREE.Mesh(new THREE.CircleGeometry(1, 72).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ ...common, opacity: 0.1 }));
    this._edge = new THREE.Mesh(new THREE.RingGeometry(1, 1, 96).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ ...common, opacity: 0.85 }));
    this._fill.renderOrder = this._edge.renderOrder = 2;
    this.group.add(this._fill, this._edge);
    this.group.visible = false;
    world.scene.add(this.group);
  }

  /** Show the ring around a hex; radius ≤ 0 hides it. */
  show(q, r, radius) {
    if (!(radius > 0)) {
      this.hide();
      return;
    }
    const worldRadius = radius * HEX_UNIT;
    this._fill.scale.setScalar(worldRadius);
    this._edge.geometry.dispose();
    this._edge.geometry = new THREE.RingGeometry(worldRadius - EDGE_WIDTH, worldRadius, 96).rotateX(-Math.PI / 2);
    this.group.position.copy(hexToWorld(q, r, TILE_TOP + 0.02));
    this.group.visible = true;
    this.current = { q, r, radius };
    this.world.requestRender();
  }

  hide() {
    if (!this.current) return;
    this.group.visible = false;
    this.current = null;
    this.world.requestRender();
  }

  /** True if the ring is currently shown around this hex. */
  isShownAt(q, r) {
    return !!this.current && this.current.q === q && this.current.r === r;
  }
}
