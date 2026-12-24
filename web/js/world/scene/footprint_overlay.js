/**
 * Footprint marker of a building being placed: a translucent hex fill with a
 * rim on every footprint tile — green when the spot is valid, red when not
 * (pulsing, so it reads as a warning). Tiles that cannot take a building at
 * all are drawn stronger. Same look as the tile selection (TerrainLayer).
 */

import { drape } from './ground.js';
import * as THREE from 'three';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';

// Tokens of the placement design (Building Placement View)
const VALID = { color: 0x6edc5a, rim: 0x9dff86, fill: 0.45 };
const INVALID = { color: 0xe14637, rim: 0xff6b5a, fill: 0.5 };
const BLOCKED_FILL = 0.75;
const RIM_OPACITY = 0.95;
/** Tiles the building may be placed on: a faint green wash. */
const AVAILABLE = { color: VALID.color, opacity: 0.22 };
const PULSE_PERIOD_S = 1.1;

export class FootprintOverlay {
  /** @param {import('./world_scene.js').WorldScene} world */
  constructor(world) {
    this.world = world;
    this._group = new THREE.Group();
    this._group.visible = false;
    world.scene.add(this._group);
    this._fillMats = [];
    this._rimMats = [];
    /** @type {THREE.InstancedMesh|null} */
    this._available = null;
    this._pulse = false;
    this._t = 0;
    this._offTicker = null;
  }

  /**
   * @param {{q:number,r:number}[]} cells
   * @param {boolean} valid
   * @param {(cell:{q:number,r:number}) => boolean} [isBlocked]  tiles drawn stronger when the spot is invalid
   */
  show(cells, valid, isBlocked = () => false) {
    this._clear();
    const style = valid ? VALID : INVALID;
    for (const cell of cells) {
      const blocked = !valid && isBlocked(cell);
      const fillMat = new THREE.MeshBasicMaterial({
        color: style.color, transparent: true, opacity: blocked ? BLOCKED_FILL : style.fill, depthWrite: false,
      });
      const rimMat = new THREE.MeshBasicMaterial({ color: style.rim, transparent: true, opacity: RIM_OPACITY, depthWrite: false });
      fillMat.userData.base = fillMat.opacity; // the pulse scales from these
      rimMat.userData.base = RIM_OPACITY;
      const fill = new THREE.Mesh(new THREE.CircleGeometry(0.97, 6).rotateX(-Math.PI / 2), fillMat);
      const rim = new THREE.Mesh(new THREE.RingGeometry(0.84, 0.97, 6).rotateX(-Math.PI / 2), rimMat);
      fill.renderOrder = rim.renderOrder = 3;
      const tile = new THREE.Group();
      tile.position.copy(hexToWorld(cell.q, cell.r, TILE_TOP + 0.03));
      tile.add(fill, rim);
      this._group.add(tile);
      this._fillMats.push(fillMat);
      this._rimMats.push(rimMat);
    }
    this._group.visible = true;
    drape(this._group);
    this._setPulse(!valid);
    this.world.requestRender();
  }

  /**
   * Faint green wash on the tiles the building may be placed on.
   * @param {{q:number,r:number}[]} cells
   */
  showAvailable(cells) {
    this._clearAvailable();
    if (cells.length) {
      const mesh = new THREE.InstancedMesh(
        new THREE.CircleGeometry(0.97, 6).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: AVAILABLE.color, transparent: true, opacity: AVAILABLE.opacity, depthWrite: false }),
        cells.length,
      );
      const m = new THREE.Matrix4();
      cells.forEach((c, i) => {
        const p = hexToWorld(c.q, c.r, TILE_TOP + 0.02);
        mesh.setMatrixAt(i, m.makeTranslation(p.x, p.y, p.z));
      });
      mesh.renderOrder = 2;
      mesh.frustumCulled = false;
      this.world.scene.add(mesh);
      drape(mesh);
      this._available = mesh;
    }
    this.world.requestRender();
  }

  _clearAvailable() {
    const mesh = this._available;
    if (!mesh) return;
    this.world.scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
    mesh.dispose();
    this._available = null;
  }

  hide() {
    this._clearAvailable();
    this._clear();
    this._group.visible = false;
    this._setPulse(false);
    this.world.requestRender();
  }

  _clear() {
    for (const tile of [...this._group.children]) {
      tile.traverse((o) => o.isMesh && o.geometry.dispose());
      this._group.remove(tile);
    }
    this._fillMats.forEach((m) => m.dispose());
    this._rimMats.forEach((m) => m.dispose());
    this._fillMats = [];
    this._rimMats = [];
  }

  /** The pulse needs a ticker (it keeps the render loop running), so only while invalid. */
  _setPulse(on) {
    if (on === this._pulse) return;
    this._pulse = on;
    this._offTicker?.();
    this._offTicker = null;
    if (!on) return;
    this._t = 0;
    this._offTicker = this.world.addTicker((dt) => {
      this._t += dt;
      const k = 0.775 + 0.225 * Math.cos((this._t / PULSE_PERIOD_S) * Math.PI * 2); // 1 → 0.55
      for (const m of [...this._fillMats, ...this._rimMats]) m.opacity = m.userData.base * k;
    });
  }

  destroy() {
    this.hide();
    this.world.scene.remove(this._group);
  }
}
