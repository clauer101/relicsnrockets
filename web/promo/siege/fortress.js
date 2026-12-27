/**
 * Kronenfels: a six-sided basalt rock in the lake with three walled hexagon terraces and the game's medieval base on
 * top. A long arched causeway with two timber bridges leads to the only gate, on the south side.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { model } from './models.js';
import { detailTexture, instances } from './terrain.js';
import { DEG, lerp, rng } from './util.js';

const COS30 = Math.cos(30 * DEG);
/** Terraces: circumradius and height of the ground. */
export const T1 = { R: 48, y: 9 };
export const T2 = { R: 32, y: 20 };
export const T3 = { R: 20.5, y: 31 };
const WALL = 5; // scale of the wall models
const WALL_MID = 0.89 * WALL; // middle of the wall model in front of its origin
/** Height of the walkway behind the battlements above the terrace. */
export const WALK = 1.17 * WALL;
export const WALL_LINE = T1.R * COS30 - 2.6;
export const GATE = new THREE.Vector3(0, T1.y, WALL_LINE);
export const CAUSEWAY = { from: T1.R * COS30, to: 152, width: 13 };
export const deckY = (z) => lerp(T1.y, 3.2, (z - CAUSEWAY.from) / (CAUSEWAY.to - CAUSEWAY.from));

const at = (x, y, z, yaw = 0, sx = 1, sy = sx, sz = sx) => new THREE.Matrix4().compose(
  new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(sx, sy, sz),
);

/** Masonry: rows of blocks with joints, as color and bump map. */
function masonry() {
  const size = 1024;
  const make = (bump) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const rand = rng(31);
    g.fillStyle = bump ? '#303030' : '#5d5852';
    g.fillRect(0, 0, size, size);
    const rows = 12;
    const rh = size / rows;
    for (let r = 0; r < rows; r++) {
      let x = r % 2 ? -50 : 0;
      while (x < size) {
        const w = rand.range(90, 170);
        const v = rand.range(-16, 16);
        g.fillStyle = bump ? `rgb(${200 + v},${200 + v},${200 + v})` : `rgb(${148 + v},${140 + v},${130 + v})`;
        g.beginPath();
        g.roundRect(x + 4, r * rh + 4, w - 8, rh - 8, 9);
        g.fill();
        x += w;
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / 11, 1 / 11);
    t.anisotropy = 8;
    if (!bump) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return new THREE.MeshStandardMaterial({ map: make(false), bumpMap: make(true), bumpScale: 3, roughness: 0.92 });
}

/** Side `i` of a hexagon: outward direction, tangent, yaw of a model whose front is +z. Side 0 faces south. */
function side(i) {
  const a = 90 * DEG + i * 60 * DEG;
  const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
  return { out, along: new THREE.Vector3(-out.z, 0, out.x), yaw: Math.atan2(out.x, out.z) };
}

/** Basalt columns down the edge of a terrace. */
function columns(spots, T, floor, rand, { rows, gap = null }) {
  const len = T.R;
  for (let i = 0; i < 6; i++) {
    const s = side(i);
    for (let k = 0; k < rows; k++) {
      const n = Math.round((len + k * 2.2) / 2.5);
      for (let j = 0; j <= n; j++) {
        const u = (j / n - 0.5) * (len + k * 2.3) + (k % 2 ? 1.2 : 0) + rand.range(-0.2, 0.2);
        const off = T.R * COS30 - 0.5 + k * 2.15 + rand.range(-0.3, 0.3);
        const x = s.out.x * off + s.along.x * u;
        const z = s.out.z * off + s.along.z * u;
        let top = T.y - (k === 0 ? rand.range(-0.35, 0.5) : rand.range(0.6, 2.6) + k * rand.range(0.8, 0.24 * (T.y - floor)));
        if (gap && i === 0 && Math.abs(u) < gap) top = Math.min(top, T.y - 2.2);
        top = Math.max(top, floor + 0.5);
        spots.push({ x, z, top, r: rand.range(1.35, 1.75), v: rand() });
      }
    }
  }
}

export async function buildFortress(scene, { flames }) {
  const rand = rng(11);
  const group = new THREE.Group();
  scene.add(group);
  const add = (geometry, material, cast = true) => {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = cast;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };

  // ── Rock ──
  const spots = [];
  columns(spots, T1, -4, rand, { rows: 5, gap: 7.5 });
  columns(spots, T2, T1.y, rand, { rows: 3 });
  columns(spots, T3, T2.y, rand, { rows: 2 });
  for (let i = 0; i < 70; i++) { // loose stacks in the water around the rock
    const a = rand.range(0, 6.283);
    const r = rand.range(56, 66);
    if (Math.abs(Math.cos(a) * r) < 14 && Math.sin(a) > 0) continue;
    for (let k = 0; k < 4; k++) spots.push({ x: Math.cos(a) * r + rand.range(-2, 2), z: Math.sin(a) * r + rand.range(-2, 2), top: rand.range(-0.5, 3.2), r: 1.4, v: rand() });
  }
  const prism = new THREE.CylinderGeometry(1, 1.04, 1, 6);
  prism.translate(0, -0.5, 0);
  const basalt = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, flatShading: true });
  const rock = new THREE.InstancedMesh(prism, basalt, spots.length);
  const color = new THREE.Color();
  spots.forEach((s, i) => {
    rock.setMatrixAt(i, at(s.x, s.top, s.z, rand.range(-0.08, 0.08), s.r, s.top + 10, s.r));
    rock.setColorAt(i, color.setHSL(0.66 + s.v * 0.05, 0.07, 0.17 + s.v * 0.13));
  });
  rock.castShadow = rock.receiveShadow = true;
  rock.frustumCulled = false;
  group.add(rock);

  // ── Terraces ──
  const detail = detailTexture(256, 1);
  detail.repeat.set(5, 5);
  const paving = new THREE.MeshStandardMaterial({ color: 0xd8c3a0, map: detail, bumpMap: detail, bumpScale: 1.5, roughness: 0.95 });
  for (const T of [T1, T2, T3]) {
    const g = new THREE.CylinderGeometry(T.R, T.R, 12, 6);
    g.rotateY(30 * DEG);
    g.translate(0, T.y - 6, 0);
    add(g, paving);
  }

  // ── Walls ──
  const wallSpots = [];
  const gateSpots = [];
  for (const [T, inset, gateSide] of [[T1, 2.6, 0], [T2, 2.4, 1], [T3, 2.2, 5]]) {
    const line = T.R * COS30 - inset;
    const len = 2 * line * Math.tan(30 * DEG);
    const s0 = T === T1 ? WALL : T === T2 ? 4.2 : 3.6;
    for (let i = 0; i < 6; i++) {
      const s = side(i);
      const put = (list, u, sx) => {
        const off = line - 0.89 * s0;
        list.push({ matrix: at(s.out.x * off + s.along.x * u, T.y - 0.2, s.out.z * off + s.along.z * u, s.yaw, sx, s0, s0) });
      };
      const run = (a, b) => {
        const n = Math.max(1, Math.round((b - a) / (1.36 * s0)));
        const w = (b - a) / n;
        for (let k = 0; k < n; k++) put(wallSpots, a + w * (k + 0.5), w / 1.355);
      };
      if (i === gateSide) {
        const half = 1.02 * s0;
        put(gateSpots, 0, s0);
        run(-len / 2, -half);
        run(half, len / 2);
      } else run(-len / 2, len / 2);
    }
  }
  const noFire = (o) => /flame|smoke/i.test(o.material.name);
  const collectFire = async (name, list, size, share = 1) => {
    const g = await model(name);
    g.scene.updateMatrixWorld(true);
    g.scene.traverse((o) => {
      if (!o.isMesh || !/flame/i.test(o.material.name)) return;
      o.geometry.computeBoundingBox();
      const c = o.geometry.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(o.matrixWorld);
      c.y = new THREE.Vector3(c.x, 0, c.z).y + new THREE.Box3().setFromObject(o).min.y;
      list.forEach((s) => { if (rand() < share) flames.push({ pos: c.clone().applyMatrix4(s.matrix), size, seed: rand() }); });
    });
  };
  await Promise.all([
    instances(group, 'buildings/city_walls', wallSpots, { skip: noFire }),
    instances(group, 'buildings/city_walls_gate', gateSpots, { skip: noFire }),
    collectFire('buildings/city_walls', wallSpots, 1.5, 0.6),
    collectFire('buildings/city_walls_gate', gateSpots, 1.9),
  ]);

  // ── Towers at the corners, houses on the terraces, the keep ──
  const towers = { 'towers/arbeleste_tower': [], 'towers/heavy_tower': [], 'towers/boiling_oil': [] };
  for (let i = 0; i < 6; i++) {
    const a = (60 * i) * DEG;
    const r1 = T1.R - 5.4;
    towers['towers/arbeleste_tower'].push({ matrix: at(Math.cos(a) * r1, T1.y, Math.sin(a) * r1, Math.PI / 2 - a, 2.75) });
    const r2 = T2.R - 4.6;
    if (i % 2 === 0) towers['towers/heavy_tower'].push({ matrix: at(Math.cos(a) * r2, T2.y, Math.sin(a) * r2, Math.PI / 2 - a, 2.1) });
  }
  towers['towers/boiling_oil'].push({ matrix: at(-13.5, T1.y, WALL_LINE - 6.4, 0, 2.3) }, { matrix: at(13.5, T1.y, WALL_LINE - 6.4, 0, 2.3) });
  const houses = [
    ['buildings/guild', 60, 34.2, T1.y, 1.9], ['buildings/manor', 120, 34.2, T1.y, 1.9], ['buildings/forge', 180, 34, T1.y, 1.8],
    ['buildings/monastery', 0, 34, T1.y, 1.9], ['buildings/guild', 270, 34, T1.y, 1.9], ['buildings/manor', 210, 23.6, T2.y, 1.5],
    ['buildings/monastery', 90, 23.4, T2.y, 1.5], ['buildings/guild', 330, 23.6, T2.y, 1.5],
  ];
  const jobs = [];
  for (const [name, list] of Object.entries(towers)) {
    jobs.push(instances(group, name, list, { skip: noFire }), collectFire(name, list, 1.6));
  }
  for (const [name, deg, r, y, s] of houses) {
    const a = deg * DEG;
    const m = at(Math.cos(a) * r, y, Math.sin(a) * r, Math.PI / 2 - a, s);
    m.multiply(new THREE.Matrix4().makeTranslation(-1.05, 0, -0.6)); // these models cover three tiles: center them
    jobs.push(instances(group, name, [{ matrix: m }], { skip: noFire }));
  }
  const keepM = at(0, T3.y, 0, 0, 5.4).multiply(new THREE.Matrix4().makeTranslation(-0.9, 0, -0.9));
  // only the core of the base: its other parts are building blocks for base_assembly.js; no chimney smoke
  const keepSkip = (o) => noFire(o) || /part_(wall|gate|corner)/.test(o.name);
  jobs.push(instances(group, 'bases/medieval', [{ matrix: keepM }], { skip: keepSkip }));
  await Promise.all(jobs);
  // beacon basins on the uppermost wall
  for (let i = 0; i < 6; i++) {
    const a = 60 * i * DEG;
    const r = T3.R - 2.6;
    const basin = add(new THREE.CylinderGeometry(1.1, 0.6, 0.9, 6), basalt);
    basin.material = new THREE.MeshStandardMaterial({ color: 0x2b2724, roughness: 0.6, metalness: 0.4 });
    const pillar = add(new THREE.CylinderGeometry(1.15, 1.4, 8, 6), paving);
    pillar.position.set(Math.cos(a) * r, T3.y + 4, Math.sin(a) * r);
    basin.position.set(Math.cos(a) * r, T3.y + 8.4, Math.sin(a) * r);
    flames.push({ pos: new THREE.Vector3(basin.position.x, T3.y + 8.6, basin.position.z), size: 3.4, seed: rand() });
  }

  // ── Causeway ──
  const stone = masonry();
  const W = CAUSEWAY.width;
  const pieces = [[CAUSEWAY.from - 2, 66], [74, 108], [116, CAUSEWAY.to + 4]];
  const solid = [];
  const plate = [];
  for (const [z0, z1] of pieces) {
    const shape = new THREE.Shape([[z0, -9], [z1, -9], [z1, deckY(z1)], [z0, deckY(z0)]].map(([x, y]) => new THREE.Vector2(x, y)));
    const n = Math.max(1, Math.floor((z1 - z0) / 11));
    const w = (z1 - z0) / n;
    for (let i = 0; i < n; i++) {
      const c = z0 + w * (i + 0.5);
      const rad = w * 0.33;
      const spring = Math.max(-1, deckY(c) - rad - 1.7);
      const hole = new THREE.Path();
      hole.moveTo(c - rad, -8.5);
      hole.lineTo(c + rad, -8.5);
      hole.lineTo(c + rad, spring);
      hole.absarc(c, spring, rad, 0, Math.PI, false);
      hole.lineTo(c - rad, -8.5);
      shape.holes.push(hole);
    }
    const g = new THREE.ExtrudeGeometry(shape, { depth: W, bevelEnabled: false, curveSegments: 10 });
    g.rotateY(-Math.PI / 2); // shape x -> world z, depth -> -x
    g.translate(W / 2, 0, 0);
    solid.push(g);
    for (const sx of [-1, 1]) {
      const rail = new THREE.Shape([[z0, deckY(z0) - 0.6], [z1, deckY(z1) - 0.6], [z1, deckY(z1) + 0.95], [z0, deckY(z0) + 0.95]].map(([x, y]) => new THREE.Vector2(x, y)));
      const r = new THREE.ExtrudeGeometry(rail, { depth: 0.8, bevelEnabled: false });
      r.rotateY(-Math.PI / 2);
      r.translate(sx > 0 ? W / 2 + 0.5 : -W / 2 + 0.3, 0, 0);
      plate.push(r);
    }
  }
  add(mergeGeometries([...solid, ...plate]), stone);
  const timber = new THREE.MeshStandardMaterial({ color: 0x8a7355, map: detail, roughness: 0.92 });
  timber.color.multiplyScalar(1.35);
  const beams = [];
  const beam = (x, y, z, sx, sy, sz, rx = 0) => { const g = new THREE.BoxGeometry(sx, sy, sz); g.rotateX(rx); g.translate(x, y, z); beams.push(g); };
  for (const z0 of [66, 108]) {
    for (let i = 0; i < 9; i++) { const z = z0 + 0.45 + i * 0.89; beam(0, deckY(z) - 0.25, z, W - 0.6, 0.4, 0.82); }
    for (const sx of [-1, 1]) {
      beam(sx * (W / 2 + 0.3), deckY(z0) + 3.4, z0 - 0.4, 0.9, 9, 0.9);
      beam(sx * (W / 2 + 0.3), deckY(z0) + 7.6, z0 + 3, 0.6, 0.6, 8);
    }
    beam(0, deckY(z0) + 7.9, z0 - 0.4, W + 2.4, 0.9, 0.9);
    for (const sx of [-1, 1]) flames.push({ pos: new THREE.Vector3(sx * (W / 2 + 0.3), deckY(z0) + 8.4, z0 - 0.4), size: 1.8, seed: rand() });
  }
  add(mergeGeometries(beams), timber);
  return { group, stone, timber };
}
