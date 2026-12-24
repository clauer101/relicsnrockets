/**
 * Golden arrows above the buildings a new building has to be built on: they
 * point straight down at the spot and bob gently, so the target of a chained
 * building (builds_on) is visible from anywhere on the map.
 */

import { groundHeight } from './ground.js';
import * as THREE from 'three';
import { TILE_TOP } from './model_rules.js';

const HEIGHT = 2.6; // arrow tip above the tile surface (clears the building models)
const BOB = 0.18;
const BOB_PERIOD_S = 1.2;

function createArrow() {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xf2c14e, emissive: 0xb8860b, emissiveIntensity: 0.6, metalness: 0.4, roughness: 0.35,
  });
  const g = new THREE.Group();
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.6, 20).rotateX(Math.PI), mat); // apex down
  tip.position.y = 0.3;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.7, 16), mat);
  shaft.position.y = 0.95;
  g.add(tip, shaft);
  g.userData.material = mat;
  return g;
}

export class TargetArrows {
  /** @param {import('./world_scene.js').WorldScene} world */
  constructor(world) {
    this.world = world;
    this._group = new THREE.Group();
    this._group.visible = false;
    world.scene.add(this._group);
    this._offTicker = null;
    this._t = 0;
  }

  /** Whether arrows are shown (read by tests). */
  get count() {
    return this._group.visible ? this._group.children.length : 0;
  }

  /**
   * Point arrows at world positions.
   * @param {{x:number, z:number}[]} points  tile (or footprint) centers
   */
  show(points) {
    this._clear();
    for (const { x, z } of points) {
      const arrow = createArrow();
      arrow.userData.ground = groundHeight(x, z);
      arrow.position.set(x, TILE_TOP + arrow.userData.ground + HEIGHT, z);
      this._group.add(arrow);
    }
    this._group.visible = points.length > 0;
    if (this._group.visible && !this._offTicker) {
      this._offTicker = this.world.addTicker((dt) => {
        this._t += dt;
        const y = TILE_TOP + HEIGHT + BOB * Math.sin((this._t / BOB_PERIOD_S) * Math.PI * 2);
        for (const a of this._group.children) a.position.y = y + a.userData.ground;
      });
    } else if (!this._group.visible) {
      this._stop();
    }
    this.world.requestRender();
  }

  hide() {
    this._clear();
    this._group.visible = false;
    this._stop();
    this.world.requestRender();
  }

  _stop() {
    this._offTicker?.();
    this._offTicker = null;
  }

  _clear() {
    for (const arrow of [...this._group.children]) {
      arrow.traverse((o) => o.isMesh && o.geometry.dispose());
      arrow.userData.material.dispose();
      this._group.remove(arrow);
    }
  }

  destroy() {
    this.hide();
    this.world.scene.remove(this._group);
  }
}
