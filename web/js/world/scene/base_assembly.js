/**
 * Modular era bases (rnr_artwork: 1_models/scripts/models/bases/footprint.py, docs/richtlinien.md §1).
 *
 * A modular base GLB holds module roots instead of one finished model:
 *   part_core             everything over the cells of the footprint (no outer wall)
 *   part_wall_<ends>      one outer edge; ends 'cc' | 'cf' | 'fc' (convex / concave corner at the left / right end)
 *   part_gate_<ends>      the same edge with the gate
 *   part_corner           every convex outer corner
 * The base is assembled per placement: a gate on every edge where the critter path enters the footprint, a wall on all
 * other outer edges. Static parts are merged per material, effect meshes (flames, smoke, flag: morph targets) per
 * material too, so a base costs 1 draw per material (atlas + up to 3 effects) whatever its size.
 *
 * Model space (glTF, metres): cell circumradius MODULE_TILE_R, origin = centre of the anchor cell, axial (q, r) at
 * x = 1.5 R q, z = R (sqrt(3)/2 q + sqrt(3) r) — hexToPixel scaled by R, so the game places it with scale 1 / R.
 * The hex math below mirrors footprint.py, which works in Blender axes (y = -z here).
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Cell circumradius the modular bases are built at (tower scale). */
export const MODULE_TILE_R = 1.4;
const AP_FULL = MODULE_TILE_R * Math.cos(Math.PI / 6);
const AXIAL_DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const DEG = Math.PI / 180;

/** Blender-axes (footprint.py) centre of cell (q, r). */
function cellCenter(q, r) {
  return [1.5 * MODULE_TILE_R * q, -MODULE_TILE_R * ((Math.sqrt(3) / 2) * q + Math.sqrt(3) * r)];
}

const dirAngle = (dq, dr) => {
  const [x, y] = cellCenter(dq, dr);
  return ((Math.round(Math.atan2(y, x) / DEG) % 360) + 360) % 360;
};

/** Outward edge normal (deg, 30 + 60k) -> axial offset, and back. */
const NORMAL_DIR = new Map(AXIAL_DIRS.map(([dq, dr]) => [dirAngle(dq, dr), [dq, dr]]));

const key = (q, r) => `${q},${r}`;

function neighbour([q, r], normal) {
  const [dq, dr] = NORMAL_DIR.get(((normal % 360) + 360) % 360);
  return [q + dq, r + dr];
}

/** @param {{q:number, r:number}[]|number[][]} cells footprint offsets (anchor = 0,0) */
function cellList(cells) {
  return cells.map((c) => (Array.isArray(c) ? c : [c.q ?? c.dq, c.r ?? c.dr]));
}

/**
 * Outer edges of a footprint, as footprint.outer_edges: [{cell:[q, r], normal, ends}].
 * @param {Array} cells
 */
export function outerEdges(cells) {
  const list = cellList(cells);
  const own = new Set(list.map(([q, r]) => key(q, r)));
  const inside = (c) => own.has(key(...c));
  const out = [];
  for (const cell of list) {
    for (let n = 30; n < 360; n += 60) {
      if (inside(neighbour(cell, n))) continue;
      const left = inside(neighbour(cell, n - 60)) ? 'f' : 'c';
      const right = inside(neighbour(cell, n + 60)) ? 'f' : 'c';
      out.push({ cell, normal: n, ends: left + right });
    }
  }
  return out;
}

/** Convex outer corners: [{cell, corner}] (corner angle in deg, as footprint.convex_corners). */
export function convexCorners(cells) {
  const list = cellList(cells);
  const own = new Set(list.map(([q, r]) => key(q, r)));
  const out = [];
  for (const cell of list) {
    for (let n = 30; n < 360; n += 60) {
      if (!own.has(key(...neighbour(cell, n))) && !own.has(key(...neighbour(cell, n + 60)))) {
        out.push({ cell, corner: (n + 30) % 360 });
      }
    }
  }
  return out;
}

/**
 * Gate edges from the critter path: where the path steps from outside into a footprint cell.
 * @param {Array} cells  footprint offsets
 * @param {{q:number, r:number}} anchor  absolute anchor cell
 * @param {{q:number, r:number}[]} path  absolute path cells, spawn -> castle
 * @returns {{cell:number[], normal:number}[]}
 */
export function gateEdges(cells, anchor, path) {
  const list = cellList(cells);
  const own = new Set(list.map(([q, r]) => key(q + anchor.q, r + anchor.r)));
  const gates = [];
  for (let i = 1; i < (path?.length ?? 0); i++) {
    const a = path[i - 1];
    const b = path[i];
    if (own.has(key(b.q, b.r)) && !own.has(key(a.q, a.r))) {
      const normal = dirAngle(a.q - b.q, a.r - b.r);
      gates.push({ cell: [b.q - anchor.q, b.r - anchor.r], normal });
    }
  }
  return gates;
}

/** Frame of an edge module in glTF model space: position (y = 0) and rotation about +Y (rad). */
function edgeFrame(cell, normal) {
  const [cx, cy] = cellCenter(...cell);
  const x = cx + AP_FULL * Math.cos(normal * DEG);
  const y = cy + AP_FULL * Math.sin(normal * DEG);
  return { pos: new THREE.Vector3(x, 0, -y), yaw: (normal + 90) * DEG };
}

function cornerFrame(cell, corner) {
  const [cx, cy] = cellCenter(...cell);
  const x = cx + MODULE_TILE_R * Math.cos(corner * DEG);
  const y = cy + MODULE_TILE_R * Math.sin(corner * DEG);
  return { pos: new THREE.Vector3(x, 0, -y), yaw: (corner + 90) * DEG };
}

/** Name of a module root: part_core, part_wall_cc, part_dock_a, ... */
export const MODULE_NAME = /part_([a-z]+(?:_[a-z]{1,2})?)$/;

/** Module roots of a loaded scene by kind ('core', 'wall_cc', 'dock_a', ...); empty when the model is not modular. */
export function moduleParts(scene) {
  const parts = {};
  scene.traverse((o) => {
    const m = MODULE_NAME.exec(o.name);
    if (m && !parts[m[1]]) parts[m[1]] = o;
  });
  return parts;
}

export function isModularBase(scene) {
  return !!moduleParts(scene).core;
}

/** A float copy of a geometry (meshopt files store quantized integers, which a baked transform would overflow). */
function floatCopy(geometry) {
  const g = new THREE.BufferGeometry();
  const conv = (a) => {
    if (a.array instanceof Float32Array && !a.normalized && !a.isInterleavedBufferAttribute) return a.clone();
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) {
      for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
    }
    return new THREE.BufferAttribute(out, a.itemSize);
  };
  for (const [name, a] of Object.entries(geometry.attributes)) g.setAttribute(name, conv(a));
  for (const [name, list] of Object.entries(geometry.morphAttributes)) g.morphAttributes[name] = list.map(conv);
  g.morphTargetsRelative = geometry.morphTargetsRelative;
  if (geometry.index) g.setIndex(Array.from(geometry.index.array));
  return g;
}

/** Bake a mesh's transform (relative to the assembly) into a float geometry, morph deltas included. */
function bake(mesh, matrix) {
  const g = floatCopy(mesh.geometry);
  g.applyMatrix4(matrix);
  const linear = new THREE.Matrix3().setFromMatrix4(matrix);
  const normalM = new THREE.Matrix3().getNormalMatrix(matrix);
  const v = new THREE.Vector3();
  for (const [name, list] of Object.entries(g.morphAttributes)) {
    for (const a of list) {
      for (let i = 0; i < a.count; i++) {
        v.fromBufferAttribute(a, i);
        if (name === 'position') v.applyMatrix3(linear); // deltas: no translation
        else v.applyNormalMatrix(normalM);
        a.setXYZ(i, v.x, v.y, v.z);
      }
      if (name === 'position' && !g.morphTargetsRelative) {
        // absolute targets also need the translation
        const t = new THREE.Vector3().setFromMatrixPosition(matrix);
        for (let i = 0; i < a.count; i++) a.setXYZ(i, a.getX(i) + t.x, a.getY(i) + t.y, a.getZ(i) + t.z);
      }
    }
  }
  return g;
}

function signature(g) {
  const attrs = Object.keys(g.attributes).sort().join(',');
  const morphs = Object.entries(g.morphAttributes).map(([n, l]) => `${n}:${l.length}`).sort().join(',');
  return `${attrs}|${morphs}|${g.index ? 'i' : 'n'}`;
}

/**
 * Assemble a modular base.
 * @param {THREE.Object3D} scene  the loaded (prepared) base scene, not modified
 * @param {THREE.AnimationClip[]} animations  its clips (flame/smoke flipbooks, flag wave)
 * @param {Array} cells  footprint offsets
 * @param {{cell:number[], normal:number}[]} gates  gate edges (gateEdges); none -> the front-most edge
 * @returns {{object:THREE.Group, clips:THREE.AnimationClip[], draws:number}}  object in model space (scale it by 1 / MODULE_TILE_R)
 */
export function assembleBase(scene, animations, cells, gates = []) {
  const parts = moduleParts(scene);
  const edges = outerEdges(cells);
  let gateSet = new Set(gates.map((g) => key(g.cell[0], g.cell[1]) + '/' + g.normal));
  if (!edges.some((e) => gateSet.has(key(...e.cell) + '/' + e.normal))) {
    // no path yet (editor, preview): the front-most edge (largest model z = towards the camera) holds the gate
    const front = edges.reduce((best, e) => (edgeFrame(e.cell, e.normal).pos.z > edgeFrame(best.cell, best.normal).pos.z ? e : best));
    gateSet = new Set([key(...front.cell) + '/' + front.normal]);
  }
  const holder = new THREE.Group();
  const put = (kind, frame) => {
    const src = parts[kind];
    if (!src) return;
    const copy = src.clone(true);
    copy.position.copy(frame.pos);
    copy.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), frame.yaw);
    copy.scale.set(1, 1, 1);
    holder.add(copy);
  };
  put('core', { pos: new THREE.Vector3(), yaw: 0 });
  for (const e of edges) {
    const gate = gateSet.has(key(...e.cell) + '/' + e.normal);
    put(`${gate ? 'gate' : 'wall'}_${e.ends}`, edgeFrame(e.cell, e.normal));
  }
  if (parts.corner) for (const c of convexCorners(cells)) put('corner', cornerFrame(c.cell, c.corner));
  return mergeModules(holder, animations, 'modular_base');
}

/**
 * Merge placed module copies into few draws.
 * @param {THREE.Group} holder  the copies, in model space
 * @param {THREE.AnimationClip[]} animations  clips of the model
 * @param {string} name
 * @returns {{object:THREE.Group, clips:THREE.AnimationClip[], draws:number}}
 */
export function mergeModules(holder, animations, name) {
  holder.updateMatrixWorld(true);

  // merge per material (static) and per material + morph layout (effects)
  const buckets = new Map();
  holder.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh) return;
    const g = bake(o, o.matrixWorld);
    const morph = Object.keys(g.morphAttributes).length > 0;
    const k = `${o.material.uuid}|${signature(g)}`;
    if (!buckets.has(k)) buckets.set(k, { material: o.material, geometries: [], morph, sources: [] });
    const b = buckets.get(k);
    b.geometries.push(g);
    b.sources.push(o.name);
  });
  const object = new THREE.Group();
  object.name = name;
  const clips = [];
  let i = 0;
  for (const b of buckets.values()) {
    const merged = b.geometries.length === 1 ? b.geometries[0] : mergeGeometries(b.geometries, false);
    if (!merged) {
      console.warn('[base_assembly] could not merge a material group; keeping parts separate');
      continue;
    }
    merged.morphTargetsRelative = b.geometries[0].morphTargetsRelative; // mergeGeometries drops it
    const mesh = new THREE.Mesh(merged, b.material);
    mesh.name = `${b.morph ? 'fx' : 'static'}_${i++}`;
    mesh.castShadow = !b.morph;
    mesh.receiveShadow = !b.morph;
    mesh.frustumCulled = !b.morph; // the morph basis is collapsed: its bounds would cull visible flames, smoke and water
    if (b.morph) {
      mesh.updateMorphTargets();
      // every flipbook of one material runs the same keys: drive the merged mesh with the clip of its first source
      const track = (name) => `${name}.morphTargetInfluences`;
      const clip = animations.find((c) => c.tracks.some((t) => b.sources.some((s) => t.name === track(s))));
      if (clip) {
        const copy = clip.clone();
        copy.name = `${mesh.name}_${clip.name}`;
        copy.tracks = copy.tracks.filter((t) => t.name.endsWith('.morphTargetInfluences')).slice(0, 1);
        copy.tracks[0].name = track(mesh.name);
        clips.push(copy);
      }
    }
    object.add(mesh);
  }
  // the clones in `holder` share geometry with the cache: nothing to dispose
  return { object, clips, draws: object.children.length };
}
