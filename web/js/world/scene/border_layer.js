/**
 * Border layer (F23): colored lines along the edges between owners — green
 * around the own empire and its fog-free surroundings, red around each enemy
 * cluster. The edges come from lib/fog_geometry.js (shared with the classic
 * map); each line is a thin flat strip inset into the hex it belongs to, which
 * matches the classic map clipping its strokes to the owning hex.
 */

import * as THREE from 'three';
import { hexCorners, parseKey } from '../../lib/hex.js';
import { borderEdges } from '../../lib/fog_geometry.js';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';

const WIDTH = 0.07;
const LIFT = 0.016;
const CORNERS = hexCorners(0, 0, 1);
const INNER = hexCorners(0, 0, 1 - WIDTH / Math.cos(Math.PI / 6));

export class BorderLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} state
   */
  constructor(world, state) {
    this.world = world;
    this.state = state;
    const material = (color) => new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -3,
    });
    this._own = new THREE.Mesh(new THREE.BufferGeometry(), material(new THREE.Color(50 / 255, 170 / 255, 70 / 255)));
    this._enemy = new THREE.Mesh(new THREE.BufferGeometry(), material(new THREE.Color(190 / 255, 45 / 255, 45 / 255)));
    for (const m of [this._own, this._enemy]) {
      m.renderOrder = 2;
      world.scene.add(m);
    }
    state.on('fog', () => this.rebuild());
  }

  rebuild() {
    const { tiles, neighbors, fog } = this.state;
    const edges = borderEdges(tiles, neighbors, fog);
    this._setEdges(this._own, edges.own);
    this._setEdges(this._enemy, edges.enemy);
    this.world.requestRender();
  }

  /** Number of drawn edges (contract tests). */
  stats() {
    const count = (m) => (m.geometry.index?.count ?? 0) / 6;
    return { own: count(this._own), enemy: count(this._enemy) };
  }

  _setEdges(mesh, edges) {
    const positions = [];
    const indices = [];
    edges.forEach(({ key, corner }, i) => {
      const { q, r } = parseKey(key);
      const c = hexToWorld(q, r, TILE_TOP + LIFT);
      const next = (corner + 1) % 6;
      for (const p of [CORNERS[corner], CORNERS[next], INNER[next], INNER[corner]]) {
        positions.push(c.x + p.x, c.y, c.z + p.y);
      }
      const a = i * 4;
      indices.push(a, a + 1, a + 2, a, a + 2, a + 3);
    });
    mesh.geometry.dispose();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    mesh.geometry = geometry;
    mesh.visible = edges.length > 0;
  }
}
