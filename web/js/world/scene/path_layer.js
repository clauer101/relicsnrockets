/**
 * Path layer: critter paths as textured ribbons on the tiles.
 *
 * Each era has its own square, seamless texture, repeated along the path
 * length, so the path looks like a road of that time. One layer draws the own
 * path, another the enemy paths clipped to the fog-free hexes (F24).
 *
 * Path points on covered hexes (own buildings, also those under construction,
 * which are see-through) are left out: the ribbon stops at the building's edge
 * instead of showing through it.
 */

import { bendable, drape } from './ground.js';
import * as THREE from 'three';
import { ERA_KEYS } from '../../lib/eras.js';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';

const TEXTURE_DIR = '/assets/sprites/paths';
/**
 * width: of the ribbon in world units, also the length of one texture repeat.
 * edgeFade: share of the width at each side over which the path fades out (alpha 0 at the edge, 1 inside).
 */
const DIRT = { width: 1.04, edgeFade: 0.4 };    // trampled ways run softly into the grass
const PAVED = { width: 0.96, edgeFade: 0.14 };  // paved roads keep their pattern up to the edge
const DIRT_ERAS = new Set(['stone', 'neolithic', 'bronze']);
const SAMPLES_PER_SEGMENT = 12;
const LIFT = 0.012;

/** Look of the path of one era; an unknown era gets the first one. */
export function pathStyle(era) {
  const key = ERA_KEYS.includes(era) ? era : ERA_KEYS[0];
  return {
    era: key,
    ...(DIRT_ERAS.has(key) ? DIRT : PAVED),
    texture: `${TEXTURE_DIR}/${key}.webp`,
    emissive: key === 'future' ? `${TEXTURE_DIR}/${key}_emissive.webp` : null,
  };
}

export class PathLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {{segments:() => {q:number,r:number}[][], subscribe:(rebuild:() => void) => void, opacity?:number,
   *          covered?:(q:number, r:number) => boolean, era?:() => (string|null)}} source
   *   segments: the polylines to draw; subscribe: registers `rebuild` for the change events;
   *   covered: hexes a building stands on, where the path is not drawn (none = draw everything);
   *   era: whose road it is, read on every rebuild (none = first era)
   */
  constructor(world, { segments, subscribe, opacity = 1, covered = null, era = () => null }) {
    this.world = world;
    this._segments = segments;
    this._covered = covered;
    /** @type {THREE.Mesh[]} */
    this._meshes = [];
    this._era = era;
    this._opacity = opacity;
    /** @type {Map<string, THREE.Material>} one per era, loaded when first drawn */
    this._materials = new Map();
    subscribe(() => this.rebuild());
  }

  _texture(url, color) {
    const texture = new THREE.TextureLoader().load(url, () => this.world.requestRender());
    if (color) texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
    return texture;
  }

  _material(style) {
    if (!this._materials.has(style.era)) {
      const material = new THREE.MeshStandardMaterial({
        map: this._texture(style.texture, true),
        vertexColors: true,            // RGBA: the alpha is the side fade of the ribbon
        transparent: true,
        opacity: this._opacity,
        side: THREE.DoubleSide,
        roughness: 1,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      });
      if (style.emissive) {
        // glowing light strips
        material.setValues({
          metalness: 0.3, roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 1.3,
          emissiveMap: this._texture(style.emissive, false),
        });
      }
      this._materials.set(style.era, material);
    }
    return this._materials.get(style.era);
  }

  rebuild() {
    for (const mesh of this._meshes) {
      this.world.scene.remove(mesh);
      mesh.geometry.dispose();
    }
    const visible = (path) => (this._covered ? path.filter((p) => !this._covered(p.q, p.r)) : path);
    const style = pathStyle(this._era());
    this._meshes = this._segments().map(visible).filter((path) => path.length >= 2).map((path) => {
      const points = path.map((p) => hexToWorld(p.q, p.r, TILE_TOP + LIFT));
      const mesh = new THREE.Mesh(bendable(ribbonGeometry(points, style)), this._material(style));
      // Drawn before the see-through buildings, so a building under construction lies over the path ending at it
      mesh.renderOrder = -1;
      mesh.receiveShadow = true;
      this.world.scene.add(mesh);
      drape(mesh);
      return mesh;
    });
    this.world.requestRender();
  }

  /** Number of drawn path segments (contract tests). */
  get count() {
    return this._meshes.length;
  }
}

function smoothstep(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Flat ribbon along a smoothed polyline (in the XZ plane). Four columns across the width: the two outer ones carry
 * alpha 0, the two inner ones (edgeFade in from each side) alpha 1, so the alpha ramps up over the edge zone.
 */
function ribbonGeometry(points, { width, edgeFade }) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.2);
  const samples = curve.getSpacedPoints((points.length - 1) * SAMPLES_PER_SEGMENT);
  const columns = [0, edgeFade, 1 - edgeFade, 1];    // across the width, 0 = left edge, 1 = right edge
  const positions = [];
  const uvs = [];
  const colors = [];
  const indices = [];
  const side = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let length = 0;
  samples.forEach((p, i) => {
    const next = samples[Math.min(i + 1, samples.length - 1)];
    const prev = samples[Math.max(i - 1, 0)];
    side.subVectors(next, prev).setY(0).normalize().cross(up).multiplyScalar(width / 2);
    if (i > 0) length += p.distanceTo(prev);
    const v = length / width;                            // square texture
    for (const t of columns) {
      const k = 2 * t - 1;                              // -1 left .. +1 right
      positions.push(p.x + side.x * k, p.y, p.z + side.z * k);
      uvs.push(t, v);
      colors.push(1, 1, 1, smoothstep(0, edgeFade, t) * smoothstep(0, edgeFade, 1 - t));
    }
    if (i > 0) {
      for (let c = 0; c < columns.length - 1; c++) {
        const a = (i - 1) * columns.length + c;         // previous sample, this strip's left column
        const b = i * columns.length + c;               // this sample, same column
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
