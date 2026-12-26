/**
 * Outline highlight: the border of the own empire (the edges walls stand on) drawn as thin flat strips
 * in the selection color. Shown while a wall's building panel is open. Each strip is centered on its hex
 * edge; round caps at both corners join the strips of neighboring hexes into one continuous line.
 */

import { drape } from './ground.js';
import * as THREE from 'three';
import { hexCorners, parseKey } from '../../lib/hex.js';
import { empireOutline } from '../../lib/fog_geometry.js';
import { hexToWorld } from './terrain.js';
import { facesLake } from '../rules/wall_rules.js';
import { TILE_TOP } from './model_rules.js';

const COLOR = 0x58a6ff; // --accent in css/world.css, same as the tile selection
const WIDTH = 0.12;
const LIFT = 0.03;
const CORNERS = hexCorners(0, 0, 1);
const HALF = WIDTH / 2;
const CAP_SEGMENTS = 12;

export class OutlineHighlight {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} state
   */
  constructor(world, state) {
    this.world = world;
    this.state = state;
    this._mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: COLOR, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3,
      }),
    );
    this._mesh.renderOrder = 3;
    this._mesh.visible = false;
    world.scene.add(this._mesh);
    this._on = false;
    state.on('tiles', () => this._on && this._rebuild());
  }

  /** Show or hide the outline. */
  setVisible(on) {
    this._on = on;
    if (on) {
      this._rebuild();
      drape(this._mesh);
    }
    else this._mesh.visible = false;
    this.world.requestRender();
  }

  /** Number of drawn edges (read by tests). */
  get edgeCount() {
    return this._mesh.visible ? this._mesh.userData.edgeCount : 0;
  }

  _rebuild() {
    const edges = empireOutline(this.state.tiles).filter((e) => !facesLake(e, this.state.terrain));
    const positions = [];
    const indices = [];
    for (const { key, corner } of edges) {
      const { q, r } = parseKey(key);
      const c = hexToWorld(q, r, TILE_TOP + LIFT);
      const a = CORNERS[corner];
      const b = CORNERS[(corner + 1) % 6];
      const len = Math.hypot(a.x + b.x, a.y + b.y);
      const nx = ((a.x + b.x) / len) * HALF;
      const ny = ((a.y + b.y) / len) * HALF;
      let base = positions.length / 3;
      for (const [p, s] of [[a, 1], [b, 1], [b, -1], [a, -1]]) {
        positions.push(c.x + p.x + nx * s, c.y, c.z + p.y + ny * s);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      for (const p of [a, b]) {
        base = positions.length / 3;
        positions.push(c.x + p.x, c.y, c.z + p.y);
        for (let k = 0; k < CAP_SEGMENTS; k++) {
          const t = (k / CAP_SEGMENTS) * Math.PI * 2;
          positions.push(c.x + p.x + Math.cos(t) * HALF, c.y, c.z + p.y + Math.sin(t) * HALF);
        }
        for (let k = 0; k < CAP_SEGMENTS; k++) {
          indices.push(base, base + 1 + k, base + 1 + ((k + 1) % CAP_SEGMENTS));
        }
      }
    }
    this._mesh.geometry.dispose();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    this._mesh.geometry = geometry;
    this._mesh.userData.edgeCount = edges.length;
    this._mesh.visible = edges.length > 0;
    this.world.requestRender();
  }
}
