/**
 * Border layer (F23): colored lines along the edges between owners — green
 * around the own empire and its fog-free surroundings, red around each enemy
 * cluster. The edges come from lib/fog_geometry.js (shared with the classic
 * map); each line is a thin flat strip centered on the hex edge. Round caps at
 * both corners join strips of neighboring hexes into one continuous outline.
 */

import * as THREE from 'three';
import { hexCorners, parseKey } from '../../lib/hex.js';
import { borderEdges } from '../../lib/fog_geometry.js';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';

const WIDTH = 0.12;
const LIFT = 0.016;
const CORNERS = hexCorners(0, 0, 1);
const HALF = WIDTH / 2;
const CAP_SEGMENTS = 12;

export class BorderLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} state
   */
  constructor(world, state) {
    this.world = world;
    this.state = state;
    const material = (color) => new THREE.MeshBasicMaterial({
      color, opacity: 1, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -3,
    });
    this._own = new THREE.Mesh(new THREE.BufferGeometry(), material(new THREE.Color(60 / 255, 255 / 255, 100 / 255)));
    this._enemy = new THREE.Mesh(new THREE.BufferGeometry(), material(new THREE.Color(255 / 255, 50 / 255, 50 / 255)));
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
    const count = (m) => m.userData.edgeCount ?? 0;
    return { own: count(this._own), enemy: count(this._enemy) };
  }

  _setEdges(mesh, edges) {
    const positions = [];
    const indices = [];
    edges.forEach(({ key, corner }) => {
      const { q, r } = parseKey(key);
      const c = hexToWorld(q, r, TILE_TOP + LIFT);
      const next = (corner + 1) % 6;
      const a = CORNERS[corner];
      const b = CORNERS[next];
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
    });
    mesh.geometry.dispose();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeBoundingSphere();
    mesh.geometry = geometry;
    mesh.userData.edgeCount = edges.length;
    mesh.visible = edges.length > 0;
  }
}
