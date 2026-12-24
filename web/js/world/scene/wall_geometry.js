/**
 * How a wall piece (rules/wall_rules.js wallLayout) is sized, placed and cut.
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
/** Miter slope of a joint: a corner type, or the slope itself (next to a gate). */
const slope = (joint) => (typeof joint === 'number' ? joint : MITER_SIGN[joint] * MITER);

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
    const normal = new THREE.Vector3(-sign, 0, slope(corner)).normalize();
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

/*
 * City gates (`<wall>_gate.glb`, rnr_artwork richtlinien 14c): a gatehouse in the middle and a post at each end. A gate is
 * made to fit any opening by moving the posts and filling the space up to the gatehouse with the wall model, clipped to
 * length, so nothing is distorted. Only an opening shorter than the model squeezes the gatehouse.
 */

/** Meters of the Blender source per model unit, and the values of the gate scripts in meters. */
const METERS = 1.4;
const CELL_APOTHEM = METERS * APOTHEM - 0.04;
const CELL_SIDE = 2 * CELL_APOTHEM * Math.tan(Math.PI / 6);
const GATE_HOUSE = 0.55;
const GATE_SPLIT = 0.565;
/** Depth of each wall's center line inside the tile edge (meters). */
const WALL_DEPTH = { earth_wall: 0.22, palisade: 0.34, city_walls: 0.32, electric_fence: 0.2 };
const toWorld = (meters) => (meters / METERS) * WALL_SCALE;

/** URL of the gate that belongs to a wall model. */
export const gateModelUrl = (wallModel) => wallModel.replace(/\.glb$/, '_gate.glb');

/**
 * World sizes of the gate of a wall model, or null for a wall without one.
 * depth: wall line inside the tile edge; length: between the post centers as modelled; house/split: half widths.
 */
export function gateSpec(wallModel) {
  const depth = WALL_DEPTH[wallModel.split('/').pop().replace(/\.glb$/, '')];
  if (depth === undefined) return null;
  return {
    depth: toWorld(depth - (CELL_APOTHEM - EDGE_Z * METERS)),
    length: toWorld(CELL_SIDE + 2 * depth * MITER),
    house: toWorld(GATE_HOUSE),
    split: toWorld(GATE_SPLIT),
  };
}

/** Distance between the post centers of a gate (rules/wall_rules.js wallLayout) of this wall. */
export function gateLength({ chord, miter }, { depth }) {
  return chord - depth * miter;
}

/** Fit the gate model (in the piece's frame, scale baked in) to `length`. Changes `geometry` and returns it. */
export function stretchGate(geometry, length, spec) {
  const shift = (length - spec.length) / 2;
  const squeeze = Math.min(1, (spec.split + shift) / spec.split);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    position.setX(i, Math.abs(x) > spec.split ? x + Math.sign(x) * shift : x * squeeze);
  }
  position.needsUpdate = true;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * The wall between the gatehouse and each post: where the wall model goes (`offset` along the gate's x) and the planes
 * that cut it to length (in the model's own frame, as clipWallMaterial takes them). Empty when the gate needs no filling.
 */
export function gateFlanks(length, spec) {
  const from = spec.house - 0.01; // tucked into the gatehouse
  const to = length / 2;
  if (to <= from) return [];
  return [-1, 1].map((side) => {
    const offset = (side * (from + to)) / 2;
    const half = (to - from) / 2;
    return { offset, planes: [new THREE.Vector4(1, 0, 0, half), new THREE.Vector4(-1, 0, 0, half)] };
  });
}

/** Matrix of a flank of a gate. */
export function flankMatrix(gate, offset) {
  return wallMatrix(gate).multiply(new THREE.Matrix4().makeTranslation(offset, 0, 0));
}
