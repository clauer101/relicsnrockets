/**
 * Small hint floating above the clicked tower, building, castle or spawnpoint: how
 * to move it (Ctrl/Cmd + drag with the mouse, long press on touch screens).
 */

import { groundHeight } from '../scene/ground.js';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { hexToWorld } from '../scene/terrain.js';
import { TILE_TOP } from '../scene/model_rules.js';

/** Height of the hint above its tile (world units). */
const HEIGHT = 1.15;

function hintText() {
  if (window.matchMedia('(pointer: coarse)').matches) return 'Hold to move';
  return `${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'} + drag to move`;
}

export class MoveHint {
  /** @param {import('../scene/world_scene.js').WorldScene} world */
  constructor(world) {
    this.world = world;
    this._label = null;
  }

  /** @param {{q:number, r:number}} hex */
  show({ q, r }) {
    this.hide();
    const el = document.createElement('div');
    el.className = 'placement-label';
    el.innerHTML = `<div class="move-hint">${hintText()}</div>`;
    this._label = new CSS2DObject(el);
    const { x, z } = hexToWorld(q, r);
    this._label.position.set(x, TILE_TOP + groundHeight(x, z) + HEIGHT, z);
    this.world.scene.add(this._label);
    this.world.requestRender();
  }

  hide() {
    if (!this._label) return;
    this.world.scene.remove(this._label);
    this._label.element.remove();
    this._label = null;
    this.world.requestRender();
  }
}
