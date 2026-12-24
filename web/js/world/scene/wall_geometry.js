/**
 * How a wall piece (rules/wall_rules.js wallPieces) is sized, placed and cut.
 * Shared by the game's wall layer and the terrain designer preview.
 */

import * as THREE from 'three';
import { TILE_TOP } from './model_rules.js';

/** Distance from the hex center to the model's wall line (wall models are authored around z = 0.832, outside = +z). */
const EDGE_Z = 0.832;
/** Distance from a tile center to its edge in world units (hex radius 1). */
export const APOTHEM = Math.sqrt(3) / 2;
export const WALL_SCALE = APOTHEM / EDGE_Z;
/** Miter: a wall at depth d (outward from the edge line) ends d·tan(30°) beyond (convex) or short of (concave) the corner. */
const MITER = Math.tan(Math.PI / 6);
const MITER_SIGN = { convex: 1, concave: -1, straight: 0 };

/** Piece transform: the origin is the owning tile's center, +z points out of the empire. `lift` moves it along z. */
export function wallMatrix({ x, z, yaw }, lift = 0) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x + Math.sin(yaw) * lift, TILE_TOP, z + Math.cos(yaw) * lift),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    new THREE.Vector3(1, 1, 1),
  );
}

/**
 * Planes (vec4: normal, constant; kept side: positive distance) that cut a piece at the miter of its two corners,
 * in the piece's local frame: x along the wall, z outward, the wall line at z = APOTHEM, corners at x = ±½.
 */
export function wallClipPlanes({ minus, plus }) {
  const plane = (sign, corner) => {
    const normal = new THREE.Vector3(-sign, 0, MITER_SIGN[corner] * MITER).normalize();
    return new THREE.Vector4(normal.x, normal.y, normal.z, -normal.dot(new THREE.Vector3(sign * 0.5, 0, APOTHEM)));
  };
  return [plane(1, plus), plane(-1, minus)];
}

/** Make `material` discard what lies outside the planes (geometry in the piece's frame, scale baked in). */
export function clipWallMaterial(material, planes) {
  material.side = THREE.DoubleSide; // the cut opens the solid: show its inside
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWallPlaneA = { value: planes[0] };
    shader.uniforms.uWallPlaneB = { value: planes[1] };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWallLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWallLocal = transformed;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWallLocal;\nuniform vec4 uWallPlaneA;\nuniform vec4 uWallPlaneB;')
      .replace('void main() {', `void main() {
  if (dot(uWallPlaneA.xyz, vWallLocal) + uWallPlaneA.w < 0.0 || dot(uWallPlaneB.xyz, vWallLocal) + uWallPlaneB.w < 0.0) discard;`);
  };
}
