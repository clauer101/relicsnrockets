/**
 * The valley of Kronenfels: a mountain lake, a flat southern shore for the besiegers, a long wooded slope in the
 * south-east for the riders, mountains all around. +x is east, +z is south, y = 0 is the water.
 */

import * as THREE from 'three';
import { Water } from 'three/addons/objects/Water.js';
import { model } from './models.js';
import { angleDiff, clamp, fbm, lerp, noise2, rng, smooth } from './util.js';

/** Direction (angle from +x toward +z) of the riders' slope. */
const SLOPE_ANGLE = 0.45;
export const SOUTH = Math.PI / 2;

/** Distance of the shoreline from the lake center in direction `a`. */
export const shoreR = (a) => 146 + 9 * Math.sin(2 * a + 1) + 6 * Math.sin(3 * a + 0.5) + 4 * Math.sin(5 * a);

/** Path of the charge, from the ridge down into the flank of the camp. */
export const CHARGE = new THREE.CatmullRomCurve3([
  [352, 128], [318, 138], [270, 148], [215, 155], [165, 160], [125, 165], [85, 170], [40, 176],
].map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
const LANE = CHARGE.getPoints(60);
export const laneDistance = (x, z) => LANE.reduce((best, p) => Math.min(best, Math.hypot(p.x - x, p.z - z)), 1e9);

/** Height of the land at (x, z). */
export function groundY(x, z) {
  const r = Math.hypot(x, z);
  const a = Math.atan2(z, x);
  const d = r - shoreR(a);
  if (d < -30) return -9;
  const south = smooth(1.15, 0.65, Math.abs(angleDiff(a, SOUTH)));
  let h = d < 0 ? Math.max(-9, d * 0.3) : 0;
  h += 3.1 * smooth(-3, 15, d);
  h += fbm(x * 0.045, z * 0.045, 3) * 0.9 * smooth(6, 40, d);
  h += (22 + 16 * fbm(x * 0.012, z * 0.012, 3)) * smooth(55, 240, d) * (1 - 0.75 * south);
  // the riders' slope
  const w = smooth(0.95, 0.3, Math.abs(angleDiff(a, SLOPE_ANGLE)));
  h += w * 62 * smooth(28, 205, d);
  // mountains, lower in the west where the sun sets
  const west = Math.exp(-((angleDiff(a, Math.PI) / 0.55) ** 2));
  const ridge = 1 - Math.abs(fbm(x * 0.0052 + 3, z * 0.0052, 5)) * 1.7;
  h += smooth(330, 660, r) * (60 + 190 * clamp(ridge)) * (1 - 0.72 * west);
  // firm ground where the causeway lands
  const landing = Math.hypot(Math.max(0, Math.abs(x) - 4), Math.max(0, 146 - z, z - 160));
  return lerp(h, 3.1, smooth(16, 5, landing));
}

/** Upward normal of the land. */
export function groundNormal(x, z, e = 1.2, out = new THREE.Vector3()) {
  return out.set(groundY(x - e, z) - groundY(x + e, z), 2 * e, groundY(x, z - e) - groundY(x, z + e)).normalize();
}

/** Gray tiling noise as a detail texture (average 1.0 after `gain`). */
export function detailTexture(size = 512, seedScale = 1) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      let amp = 0.5;
      for (let o = 0; o < 6; o++) {
        const p = 8 * seedScale * 2 ** o;
        v += amp * noise2((x / size) * p, (y / size) * p, p);
        amp *= 0.62;
      }
      const g = clamp(0.38 + v * 0.42) * 255;
      data.set([g, g, g, 255], (y * size + x) * 4);
    }
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Tiling normal map of small waves. */
function waveNormals(size = 512) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      for (const [p, amp] of [[6, 1], [13, 0.6], [29, 0.32], [61, 0.16]]) v += amp * noise2((x / size) * p, (y / size) * p, p);
      h[y * size + x] = v;
    }
  }
  const data = new Uint8Array(size * size * 4);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = new THREE.Vector3((at(x - 1, y) - at(x + 1, y)) * 9, (at(x, y - 1) - at(x, y + 1)) * 9, 1).normalize();
      data.set([(n.x * 0.5 + 0.5) * 255, (n.y * 0.5 + 0.5) * 255, (n.z * 0.5 + 0.5) * 255, 255], (y * size + x) * 4);
    }
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const C = (hex) => new THREE.Color(hex);
const GRASS = C(0x6f7434);
const DRY = C(0xa98442);
const RUST = C(0x8a4f26);
const MUD = C(0x4c3a2a);
const SAND = C(0x8d7f66);
const ROCK = C(0x5b5a60);
const SNOW = C(0xe6e4ee);

function landColor(x, z, h, slope) {
  const n1 = fbm(x * 0.02, z * 0.02, 3);
  const n2 = fbm(x * 0.09 + 40, z * 0.09, 3);
  const c = GRASS.clone().lerp(DRY, clamp(0.45 + n1 * 0.9)).lerp(RUST, clamp(0.15 + n2 * 0.7) * 0.6);
  const d = Math.hypot(x, z) - shoreR(Math.atan2(z, x));
  c.lerp(SAND, smooth(9, 1, d + n2 * 3));
  // trampled ground: camp, landing of the causeway, track of the riders
  const camp = smooth(75, 35, Math.hypot(x * 0.75, z - 178)) * smooth(-2, 6, d);
  c.lerp(MUD, clamp(camp * (0.65 + n2 * 0.5)));
  c.lerp(MUD, 0.45 * smooth(16, 5, laneDistanceFast(x, z)) * (0.7 + n2 * 0.5));
  c.lerp(ROCK, smooth(0.62, 1.0, slope + n2 * 0.12));
  c.lerp(ROCK, smooth(70, 120, h + n1 * 25));
  c.lerp(SNOW, smooth(118, 160, h + n1 * 30) * smooth(1.6, 0.8, slope));
  return c;
}
const laneDistanceFast = (x, z) => (x < 20 || x > 380 || z < 90 || z > 215 ? 99 : laneDistance(x, z));

/** Land mesh: one grid, dense in the middle and coarse toward the horizon. */
export function buildLand({ cells = 620 } = {}) {
  const N = cells + 1;
  const warp = (u) => Math.sign(u) * (330 * Math.abs(u) + 620 * Math.abs(u) ** 4);
  const pos = new Float32Array(N * N * 3);
  const nor = new Float32Array(N * N * 3);
  const col = new Float32Array(N * N * 3);
  const uv = new Float32Array(N * N * 2);
  const n = new THREE.Vector3();
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = warp((i / cells) * 2 - 1);
      const z = warp((j / cells) * 2 - 1);
      const k = j * N + i;
      const h = groundY(x, z);
      groundNormal(x, z, 1.5, n);
      pos.set([x, h, z], k * 3);
      nor.set([n.x, n.y, n.z], k * 3);
      const c = landColor(x, z, h, Math.hypot(n.x, n.z) / n.y);
      col.set([c.r, c.g, c.b], k * 3);
      uv.set([x / 9, z / 9], k * 2);
    }
  }
  const index = new Uint32Array(cells * cells * 6);
  let w = 0;
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * N + i;
      index.set([a, a + N, a + 1, a + 1, a + N, a + N + 1], w);
      w += 6;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  const detail = detailTexture();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, bumpMap: detail, bumpScale: 2.2, roughness: 0.96, metalness: 0 });
  mat.color.setScalar(2.1); // the detail map is about 0.5 gray in linear light
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

export function buildWater() {
  const water = new Water(new THREE.CircleGeometry(230, 96), {
    textureWidth: 1536, textureHeight: 1536, waterNormals: waveNormals(), distortionScale: 1.7,
    sunDirection: new THREE.Vector3(-1, 0.2, 0), sunColor: 0xffa060, waterColor: 0x0b2430, fog: true,
  });
  water.rotation.x = -Math.PI / 2;
  water.material.uniforms.size.value = 1.3;
  return water;
}

// ── Forest ─────────────────────────────────────────────────

const KENNEY = '/nature/kenney_nature/Models/GLTF%20format/';
const QUATERNIUS = '/nature/quaternius_mega/glTF/';
const LEAF_COLORS = [0xd9862a, 0xc85f1f, 0xe0a63a, 0xa83a1e, 0xb8742c, 0xd2732a];

/** Leaves keep their shape and shading but take the autumn color of the instance. */
function autumnLeaves(material) {
  const m = material.clone();
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      diffuseColor.rgb = vec3( min( 1.4, dot( diffuseColor.rgb, vec3( 0.3, 0.62, 0.08 ) ) * 3.4 + 0.12 ) );`);
  };
  m.customProgramCacheKey = () => 'autumn';
  m.alphaTest = 0.45;
  m.transparent = false;
  m.side = THREE.DoubleSide;
  return m;
}

/** Instances of a static model: spots [{matrix, color?}]. Returns the meshes. */
export async function instances(scene, name, spots, { leaves = false, recolor = null, skip = null, cast = true } = {}) {
  if (!spots.length) return [];
  const g = await model(name);
  g.scene.updateMatrixWorld(true);
  const made = [];
  g.scene.traverse((o) => {
    if (!o.isMesh || (skip && skip(o))) return;
    const isLeaf = /leaf|leaves|leafs/i.test(o.material.name);
    let mat = o.material;
    if (leaves && isLeaf) mat = autumnLeaves(mat);
    else if (recolor && recolor(o)) { mat = mat.clone(); mat.color.set(recolor(o)); }
    if (mat.metalness > 0.5) { mat = mat.clone(); mat.metalness = 0; mat.roughness = 0.9; }
    let geometry = o.geometry;
    if (Object.keys(geometry.morphAttributes).length) { geometry = geometry.clone(); geometry.morphAttributes = {}; } // still copies need no morphs
    const inst = new THREE.InstancedMesh(geometry, mat, spots.length);
    const m = new THREE.Matrix4();
    spots.forEach((s, i) => {
      inst.setMatrixAt(i, m.multiplyMatrices(s.matrix, o.matrixWorld));
      if (isLeaf && s.color) inst.setColorAt(i, s.color);
    });
    inst.castShadow = cast;
    inst.receiveShadow = true;
    inst.frustumCulled = false;
    scene.add(inst);
    made.push(inst);
  });
  return made;
}

/** Places where no tree may stand: camp, track, landing, ridge line and the camera positions of the shots. */
const CLEAR = [[0, 178, 88], [330, 134, 30], [-122, 130, 34], [-100, 122, 26]];

export async function buildForest(scene) {
  const rand = rng(7);
  const near = {};
  const far = {};
  const add = (set, key, x, z, s, color) => {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, groundY(x, z) - 0.1, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rand.range(-0.05, 0.05), rand.range(0, 6.28), rand.range(-0.05, 0.05))),
      new THREE.Vector3(s, s * rand.range(0.9, 1.15), s),
    );
    (set[key] ??= []).push({ matrix: m, color });
  };
  const leaf = () => new THREE.Color(rand.pick(LEAF_COLORS)).offsetHSL(rand.range(-0.015, 0.015), 0, rand.range(-0.06, 0.06));
  const pine = () => new THREE.Color(0x2f4a35).offsetHSL(rand.range(-0.02, 0.02), 0, rand.range(-0.04, 0.04));
  let tries = 0;
  let count = 0;
  while (count < 5200 && tries++ < 60000) {
    const x = rand.range(-560, 560);
    const z = rand.range(-560, 560);
    const r = Math.hypot(x, z);
    const d = r - shoreR(Math.atan2(z, x));
    if (d < 9 || r > 560) continue;
    if (CLEAR.some(([cx, cz, cr]) => Math.hypot(x - cx, z - cz) < cr)) continue;
    const lane = laneDistanceFast(x, z);
    if (lane < 21 + 5 * fbm(x * 0.05, z * 0.05, 2)) continue;
    const thick = fbm(x * 0.013 + 9, z * 0.013, 3);
    if (rand() > 0.55 + thick * 1.3) continue;
    const n = groundNormal(x, z, 3);
    if (n.y < 0.72 || groundY(x, z) > 112) continue;
    count++;
    const isPine = rand() < 0.32 + 0.4 * fbm(x * 0.008, z * 0.008 + 5, 2);
    // detailed trees near the lake and beside the track, simple ones for the distance
    if (d < 34 || lane < 48) {
      const kind = isPine ? `Pine_${rand.pick([1, 3, 5])}` : rand() < 0.06 ? 'TwistedTree_3' : `CommonTree_${rand.pick([1, 3, 5])}`;
      add(near, kind, x, z, kind.startsWith('Twisted') ? rand.range(0.8, 1.1) : rand.range(1.15, 1.9), isPine ? pine() : leaf());
    } else {
      const kind = isPine ? rand.pick(['tree_pineRoundC', 'tree_pineTallA_detailed']) : rand.pick(['tree_default_fall', 'tree_oak_fall', 'tree_detailed_fall', 'tree_tall_fall']);
      add(far, kind, x, z, rand.range(7, 11), isPine ? pine() : leaf());
    }
  }
  const jobs = [
    ...Object.entries(near).map(([k, s]) => instances(scene, `${QUATERNIUS}${k}.gltf`, s, { leaves: true })),
    ...Object.entries(far).map(([k, s]) => instances(scene, `${KENNEY}${k}.glb`, s, {
      recolor: (o) => (/leaf/i.test(o.material.name) ? 0xffffff : 0x5a4636),
    })),
  ];
  // boulders and tufts along the shore, the track and the ridge
  const rocks = {};
  for (let i = 0; i < 900; i++) {
    const a = rand.range(0, 6.283);
    const onLane = i % 3 === 0;
    const p = onLane ? CHARGE.getPoint(rand()) : null;
    const x = onLane ? p.x + rand.range(-24, 24) : Math.cos(a) * (shoreR(a) + rand.range(-3, 12));
    const z = onLane ? p.z + rand.range(-24, 24) : Math.sin(a) * (shoreR(a) + rand.range(-3, 12));
    if (Math.abs(x) < 12 && z > 100) continue;
    if (onLane && (laneDistance(x, z) < 17 || p.x < 175)) continue;
    add(rocks, `Rock_Medium_${1 + (i % 3)}`, x, z, rand.range(0.25, 1.1) * (rand() < 0.1 ? 2 : 1));
  }
  jobs.push(...Object.entries(rocks).map(([k, s]) => instances(scene, `${QUATERNIUS}${k}.gltf`, s, { recolor: () => 0xe0d8d4 })));
  const tufts = {};
  for (let i = 0; i < 5200; i++) {
    const zone = i % 4;
    const p = CHARGE.getPoint(rand());
    const x = zone === 0 ? rand.range(-90, 120) : p.x + rand.range(-26, 26);
    const z = zone === 0 ? rand.range(150, 215) : p.z + rand.range(-26, 26);
    if (Math.hypot(x, z) - shoreR(Math.atan2(z, x)) < 8 || (Math.abs(x) < 9 && z < 190)) continue;
    add(tufts, rand.pick(['Grass_Common_Short', 'Grass_Wispy_Short']), x, z, rand.range(0.35, 0.75), new THREE.Color(rand.pick([0xb99a4a, 0x9a8a3e, 0xc09048])));
  }
  jobs.push(...Object.entries(tufts).map(([k, s]) => instancesTuft(scene, `${QUATERNIUS}${k}.gltf`, s)));
  await Promise.all(jobs);
  return count;
}

async function instancesTuft(scene, name, spots) {
  const g = await model(name);
  g.scene.updateMatrixWorld(true);
  g.scene.traverse((o) => {
    if (!o.isMesh) return;
    const mat = autumnLeaves(o.material);
    const inst = new THREE.InstancedMesh(o.geometry, mat, spots.length);
    spots.forEach((s, i) => { inst.setMatrixAt(i, new THREE.Matrix4().multiplyMatrices(s.matrix, o.matrixWorld)); inst.setColorAt(i, s.color); });
    inst.receiveShadow = true;
    inst.frustumCulled = false;
    scene.add(inst);
  });
}
