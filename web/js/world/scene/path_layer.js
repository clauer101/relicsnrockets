/**
 * Path layer: critter paths as textured ribbons on the tiles.
 *
 * Uses the classic path texture (a 1:8 vertical strip) repeated along the
 * path length, so the 3D path matches the 2D look. One layer draws the own
 * path, another the enemy paths clipped to the fog-free hexes (F24).
 *
 * Path points on covered hexes (own buildings, also those under construction,
 * which are see-through) are left out: the ribbon stops at the building's edge
 * instead of showing through it.
 */

import * as THREE from 'three';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';

const TEXTURE_URL = '/assets/sprites/maps/path1.webp';
const WIDTH = 0.38;            // same relative width as the 2D path (0.38 × hex radius)
const TEXTURE_ASPECT = 8.3;    // path1.webp is 123 × 1024
const SAMPLES_PER_SEGMENT = 12;
const LIFT = 0.012;

export class PathLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {{segments:() => {q:number,r:number}[][], subscribe:(rebuild:() => void) => void, opacity?:number,
   *          covered?:(q:number, r:number) => boolean}} source
   *   segments: the polylines to draw; subscribe: registers `rebuild` for the change events;
   *   covered: hexes a building stands on, where the path is not drawn (none = draw everything)
   */
  constructor(world, { segments, subscribe, opacity = 1, covered = null }) {
    this.world = world;
    this._segments = segments;
    this._covered = covered;
    /** @type {THREE.Mesh[]} */
    this._meshes = [];
    const texture = new THREE.TextureLoader().load(TEXTURE_URL, () => world.requestRender());
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
    this._material = new THREE.MeshStandardMaterial({
      map: texture,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      roughness: 1,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    subscribe(() => this.rebuild());
  }

  rebuild() {
    for (const mesh of this._meshes) {
      this.world.scene.remove(mesh);
      mesh.geometry.dispose();
    }
    const visible = (path) => (this._covered ? path.filter((p) => !this._covered(p.q, p.r)) : path);
    this._meshes = this._segments().map(visible).filter((path) => path.length >= 2).map((path) => {
      const mesh = new THREE.Mesh(ribbonGeometry(path.map((p) => hexToWorld(p.q, p.r, TILE_TOP + LIFT))), this._material);
      // Drawn before the see-through buildings, so a building under construction lies over the path ending at it
      mesh.renderOrder = -1;
      mesh.receiveShadow = true;
      this.world.scene.add(mesh);
      return mesh;
    });
    this.world.requestRender();
  }

  /** Number of drawn path segments (contract tests). */
  get count() {
    return this._meshes.length;
  }
}

/** Flat ribbon along a smoothed polyline (in the XZ plane). */
function ribbonGeometry(points) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.2);
  const samples = curve.getSpacedPoints((points.length - 1) * SAMPLES_PER_SEGMENT);
  const positions = [];
  const uvs = [];
  const indices = [];
  const side = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let length = 0;
  samples.forEach((p, i) => {
    const next = samples[Math.min(i + 1, samples.length - 1)];
    const prev = samples[Math.max(i - 1, 0)];
    side.subVectors(next, prev).setY(0).normalize().cross(up).multiplyScalar(WIDTH / 2);
    if (i > 0) length += p.distanceTo(prev);
    const v = length / (WIDTH * TEXTURE_ASPECT);
    positions.push(p.x - side.x, p.y, p.z - side.z, p.x + side.x, p.y, p.z + side.z);
    uvs.push(0, v, 1, v);
    if (i > 0) {
      const a = (i - 1) * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
