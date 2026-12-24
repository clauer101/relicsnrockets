/**
 * Dev-only "q,r" labels on every map tile (toggle with the L key).
 */

import { groundHeight } from '../scene/ground.js';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { parseKey } from '../../lib/hex.js';
import { hexToWorld } from '../scene/terrain.js';

export class CoordLabels {
  /**
   * @param {import('../scene/world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} state
   */
  constructor(world, state) {
    this.world = world;
    this.state = state;
    this.visible = false;
    this._objects = [];
    state.on('tiles', () => this.visible && this._build());
    this._onKey = (e) => {
      if ((e.key === 'l' || e.key === 'L') && !e.target.closest?.('input, textarea')) this.toggle();
    };
    document.addEventListener('keydown', this._onKey);
  }

  toggle() {
    this.visible = !this.visible;
    if (this.visible) this._build();
    else this._clear();
    this.world.requestRender();
  }

  _build() {
    this._clear();
    for (const key of this.state.tiles.keys()) {
      const { q, r } = parseKey(key);
      const el = document.createElement('div');
      el.className = 'hex-label';
      el.textContent = key;
      const obj = new CSS2DObject(el);
      obj.position.copy(hexToWorld(q, r, 0.35));
      obj.position.y += groundHeight(obj.position.x, obj.position.z);
      this.world.scene.add(obj);
      this._objects.push(obj);
    }
  }

  _clear() {
    for (const obj of this._objects) {
      this.world.scene.remove(obj);
      obj.element.remove();
    }
    this._objects = [];
  }
}
