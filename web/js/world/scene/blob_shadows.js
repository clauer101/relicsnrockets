/**
 * Blob shadows: a soft dark disc under each moving unit, all drawn as one
 * instanced mesh. Critters use these instead of real shadow casting, which
 * would draw every critter part a second time in the shadow pass.
 */

import { drape } from './ground.js';
import * as THREE from 'three';
import { TILE_TOP } from './model_rules.js';

const LIFT = 0.008;
const OPACITY = 0.55;
const MIN_CAPACITY = 32;

/** Radial gradient: dark center fading to transparent. */
function gradientTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.6)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

export class BlobShadows {
  /** @param {THREE.Object3D} parent */
  constructor(parent) {
    this.parent = parent;
    this._geometry = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    this._material = new THREE.MeshBasicMaterial({
      map: gradientTexture(), color: 0x000000, transparent: true, opacity: OPACITY, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2,
    });
    this._mesh = null;
    this._grow(MIN_CAPACITY);
    this._m = new THREE.Matrix4();
    this._s = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
  }

  /** @param {{position:THREE.Vector3, radius:number}[]} units */
  update(units) {
    if (units.length > this._mesh.instanceMatrix.count) this._grow(units.length * 2);
    units.forEach(({ position, radius }, i) => {
      this._p.set(position.x, TILE_TOP + LIFT, position.z);
      this._s.set(radius, 1, radius);
      this._mesh.setMatrixAt(i, this._m.compose(this._p, this._q, this._s));
    });
    this._mesh.count = units.length;
    drape(this._mesh);
    this._mesh.instanceMatrix.needsUpdate = true;
  }

  _grow(capacity) {
    if (this._mesh) {
      this.parent.remove(this._mesh);
      this._mesh.dispose();
    }
    this._mesh = new THREE.InstancedMesh(this._geometry, this._material, capacity);
    this._mesh.count = 0;
    this._mesh.frustumCulled = false;
    this._mesh.renderOrder = 1;
    this.parent.add(this._mesh);
  }
}
