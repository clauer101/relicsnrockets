/**
 * Marking of a selected boosting building: rims on the tiles it reaches (from
 * the server, summary.boosts.sources), gold for an economy boost and red for a
 * tower boost, and the blue selection look on all tiles of the building itself.
 */

import { drape } from './ground.js';
import * as THREE from 'three';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';

const GOLD = 0xffd700;
const RED = 0xe46a5e; // --danger in css/world.css (red of the mini map)
const FILL_OPACITY = 0.14;
// Same look as the tile selection (TerrainLayer)
const BLUE = 0x58a6ff; // --accent in css/world.css
const BLUE_FILL_OPACITY = 0.18;

export class BoostOverlay {
  /** @param {import('./world_scene.js').WorldScene} world */
  constructor(world) {
    this.world = world;
    this._group = new THREE.Group();
    world.scene.add(this._group);
    this._rim = new THREE.RingGeometry(0.82, 0.97, 6).rotateX(-Math.PI / 2);
    this._fill = new THREE.CircleGeometry(0.97, 6).rotateX(-Math.PI / 2);
    const common = { color: GOLD, transparent: true, depthWrite: false };
    this._rimMat = new THREE.MeshBasicMaterial({ ...common, opacity: 0.95 });
    this._fillMat = new THREE.MeshBasicMaterial({ ...common, opacity: FILL_OPACITY });
    this._ownRimMat = new THREE.MeshBasicMaterial({ ...common, color: BLUE, opacity: 0.9 });
    this._ownFillMat = new THREE.MeshBasicMaterial({ ...common, color: BLUE, opacity: BLUE_FILL_OPACITY });
    /** Boosted cells currently marked (also read by tests). @type {{q:number,r:number}[]} */
    this.cells = [];
    /** Cells of the building itself. @type {{q:number,r:number}[]} */
    this.own = [];
  }

  /**
   * @param {{q:number,r:number}[]} cells  boosted tiles
   * @param {{q:number,r:number}[]} [own]  tiles of the building (blue)
   * @param {'building'|'tower'} [kind]  what the boost strengthens (gold or red)
   */
  show(cells, own = [], kind = 'building') {
    if (!cells.length) own = []; // only boosting buildings are marked here
    if (!cells.length && !this.cells.length) return;
    this._group.clear();
    const color = kind === 'tower' ? RED : GOLD;
    this._rimMat.color.setHex(color);
    this._fillMat.color.setHex(color);
    this._add(cells, this._fillMat, this._rimMat);
    this._add(own, this._ownFillMat, this._ownRimMat);
    drape(this._group);
    this.cells = cells;
    this.own = own;
    this.world.requestRender();
  }

  _add(cells, fillMat, rimMat) {
    for (const { q, r } of cells) {
      for (const [geometry, material] of [[this._fill, fillMat], [this._rim, rimMat]]) {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.copy(hexToWorld(q, r, TILE_TOP + 0.025));
        mesh.renderOrder = 3;
        this._group.add(mesh);
      }
    }
  }

  hide() {
    this.show([]);
  }
}
