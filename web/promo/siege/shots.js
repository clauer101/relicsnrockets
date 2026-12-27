/**
 * The film: eight shots cut on the beat of the music (100 bpm, 0.6 s). A shot is a pure function of its time t:
 * update(world, t) places every figure, camera(world, t) returns the pose. The story: Kronenfels is besieged by
 * land and by water; Borin's torch riders come down through the autumn forest and close a ring of fire around the lake.
 */

import * as THREE from 'three';
import { EASE, handheld, keys } from '/promo/cinema/rig.js';
import { CAUSEWAY, GATE, T1, WALK, WALL_LINE, deckY } from './fortress.js';
import { LENGTH, onTrack, stand, wedge } from './riders.js';
import { CATAPULTS, flight } from './siege.js';
import { groundNormal, groundY, shoreR } from './terrain.js';
import { TAU, clamp, lerp, rng, smooth } from './util.js';

/** Camera that depends on the time alone. */
const timed = (fn) => (_world, t) => fn(t);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const NORTH = V(0, 0, -1);
const DUST = new THREE.Color(0x8d7258);
const SMOKE = new THREE.Color(0x3a3236);
const STONE_DUST = new THREE.Color(0x8a6a58);
const EMBER = new THREE.Color(1, 0.36, 0.08);
const UP = V(0, 1, 0);

// ── Standing cast ──────────────────────────────────────────

const KINDS = ['swordman', 'warrior', 'pikeneer', 'swordman', 'warrior', 'bowman'];
const tint = (rand) => new THREE.Color().setHSL(rand.range(0.05, 0.12), rand.range(0, 0.25), rand.range(0.72, 1));

/** Column on the causeway: ranks of five that march toward the gate. */
const COLUMN = (() => {
  const rand = rng(101);
  return Array.from({ length: 165 }, (_, i) => ({
    row: Math.floor(i / 5), x: ((i % 5) - 2) * 2.35 + rand.range(-0.4, 0.4), dz: rand.range(-0.6, 0.6),
    kind: rand.pick(KINDS), seed: rand() * 3, scale: rand.range(0.94, 1.08), tint: tint(rand),
  }));
})();

/** Blocks of troops on the southern shore. */
const CAMP = (() => {
  const rand = rng(102);
  const list = [];
  for (const [cx, cz, cols, rows] of [[-32, 160, 9, 4], [33, 160, 9, 4], [-62, 184, 7, 5], [4, 190, 10, 4], [70, 181, 8, 6], [-14, 171, 3, 5], [14, 171, 3, 5]]) {
    for (let i = 0; i < cols * rows; i++) {
      const x = cx + ((i % cols) - cols / 2) * 2.7 + rand.range(-0.5, 0.5);
      const z = cz + (Math.floor(i / cols) - rows / 2) * 2.9 + rand.range(-0.5, 0.5);
      if (CATAPULTS.some((c) => Math.hypot(c.x - x, c.z - z) < 8.6)) continue;
      list.push({ x, z, kind: rand.pick(KINDS), seed: rand() * 3, scale: rand.range(0.94, 1.08), tint: tint(rand), cheer: rand() < 0.45 });
    }
  }
  return list;
})();

/** Defenders behind the battlements of the south wall and on the terrace above. */
const DEFENDERS = (() => {
  const rand = rng(103);
  const list = [];
  for (let i = 0; i < 20; i++) {
    const x = (i < 10 ? -1 : 1) * (7.4 + (i % 10) * 1.75);
    if (Math.abs(x) > 22) continue;
    list.push({ x: x + rand.range(-0.25, 0.25), y: T1.y + WALK - 0.2, z: WALL_LINE - 0.55, bow: i % 3 !== 2, seed: rand(), scale: 0.9 });
  }
  return list;
})();

function marchColumn(w, time, { speed = 1.6, head = 58, hold = 0 } = {}) {
  for (const s of COLUMN) {
    const start = head + s.row * 2.85 + s.dz;
    const z = Math.max(head - 8 + s.row * 2.2, start - speed * Math.max(0, time - hold));
    const p = V(s.x, z < CAUSEWAY.to ? deckY(z) : groundY(s.x, z), z);
    if (z > 158) continue;
    w.crowd.add(`${s.kind}.walk`, time * (speed / 1.75) + s.seed, stand(p, NORTH, s.scale, 0), s.tint);
  }
}

function camp(w, time, { without = null, march = 0 } = {}) {
  for (const s of CAMP) {
    if (without && without(s)) continue;
    const z = s.z - march * time;
    const p = V(s.x, groundY(s.x, z), z);
    const cheer = s.cheer && (s.kind === 'swordman' || s.kind === 'warrior');
    w.crowd.add(cheer ? `${s.kind}.cheer` : `${s.kind}.walk`, time * (cheer ? 1 : 0.55) + s.seed, stand(p, NORTH, s.scale), s.tint);
  }
}

const DRAW = 1.33;
const CYCLE = 2.7;
/** Defenders shoot in turns; the arrows start with their release. */
function defend(w, time) {
  for (const d of DEFENDERS) {
    const m = stand2(V(d.x, d.y, d.z), V(0, 0, 1), d.scale);
    if (!d.bow) { w.crowd.add('crusader.idle', time + d.seed * 2, m); continue; }
    const c = (((time + d.seed * CYCLE) % CYCLE) + CYCLE) % CYCLE;
    if (c < DRAW) w.crowd.add('bowman.draw', c, m); else w.crowd.add('bowman.loose', c - DRAW, m);
  }
}
const stand2 = (p, d, scale) => {
  const r = new THREE.Vector3().crossVectors(UP, d).normalize();
  return new THREE.Matrix4().makeBasis(r, UP.clone(), d.clone().normalize()).scale(V(scale, scale, scale)).setPosition(p);
};

/** Arrows in both directions between wall and causeway, a steady rain. */
function arrowRain(w, time, { rate = 46, up = true, down = true } = {}) {
  const life = 3.4;
  for (let k = Math.ceil((time - life) * rate); k <= time * rate; k++) {
    const rand = rng(k + 90000);
    const born = k / rate;
    const goesUp = rand() < 0.45;
    if (goesUp ? !up : !down) continue;
    const wall = V(rand.range(-21, 21), T1.y + WALK + 1.5, WALL_LINE);
    const z = rand.range(60, 104);
    const field = V(rand.range(-5.5, 5.5), deckY(z) + 0.25, z);
    const T = rand.range(1.15, 1.7);
    const u = (time - born) / T;
    if (goesUp) {
      field.y += 1.8;
      wall.y += rand.range(-4, 1.5);
      w.fx.arrow(field, wall, u, rand.range(5, 9));
    } else w.fx.arrow(wall, field, u, rand.range(2, 5));
  }
}

/** Ram under its roof, pushed by eight critters. */
function ram(w, time, z) {
  const scale = 1.95;
  const y = deckY(z);
  w.crowd.add('ram', time, stand2(V(0, y, z), NORTH, scale));
  for (let i = 0; i < 8; i++) {
    const sx = i % 2 ? 1 : -1;
    const pz = z - 2.6 + Math.floor(i / 2) * 2.0;
    w.crowd.add(i % 3 ? 'swordman.walk' : 'warrior.walk', time * 1.05 + i * 0.37, stand2(V(sx * 3.15, deckY(pz), pz), NORTH, 1));
  }
}

/** Loose escort beside and in front of the ram. */
const ESCORT = (() => {
  const rand = rng(104);
  return Array.from({ length: 22 }, (_, i) => ({ x: (i % 2 ? 1 : -1) * rand.range(4.7, 5.7), dz: -5.4 + Math.floor(i / 2) * 1.75 + rand.range(-0.4, 0.4), kind: rand.pick(['warrior', 'swordman', 'pikeneer', 'knight']), seed: rand() * 2, tint: tint(rand) }));
})();
function escort(w, time, z) {
  for (const e of ESCORT) { const ez = z + e.dz; w.crowd.add(`${e.kind}.walk`, time * 1.2 + e.seed, stand2(V(e.x, deckY(ez), ez), NORTH, 1), e.tint); }
}

function raftAt(w, time, x, z, ramp = 0, yaw = 0) {
  w.raft.position.set(x, -0.15 + Math.sin(time * 1.3) * 0.12, z);
  w.raft.rotation.set(Math.sin(time * 1.1) * 0.008, yaw, Math.sin(time * 0.9 + 1) * 0.012);
  w.ramp.rotation.x = lerp(1.32, -0.12, ramp);
  w.raft.updateMatrixWorld(true);
  const rand = rng(77);
  for (let i = 0; i < 16; i++) {
    const top = i < 8;
    const p = top ? V(-2.2 + (i % 4) * 1.45, 16.6, -3.6 + Math.floor(i / 4) * 2.2) : V((i % 2 ? 5 : -5) + rand.range(-0.4, 0.4), 1.25, -5 + Math.floor((i - 8) / 2) * 3.4);
    const kind = rand.pick(top ? ['swordman.cheer', 'warrior.cheer'] : ['swordman.walk', 'pikeneer.walk']);
    w.crowd.add(kind, time + rand() * 2, w.raft.matrixWorld.clone().multiply(stand2(p, NORTH, 1)));
  }
}

/** Burning boulder from a catapult; returns its position or null. */
function boulder(w, time, t0, T, a, b, arc, seed) {
  const path = (tt) => (tt < t0 || tt > t0 + T ? null : flight(a, b, arc, (tt - t0) / T));
  const p = path(time);
  if (p) {
    w.fx.boulders.add(new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromAxisAngle(V(1, 0.3, 0.2).normalize(), time * 7), V(1, 1, 1)));
    for (let i = 0; i < 5; i++) { // flames wrap the ball and lean back along its way
      const q = path(Math.max(t0, time - i * 0.006));
      w.fx.flames.add(V(q.x, q.y - 0.75 + i * 0.05, q.z), 1.15 - i * 0.1, 2.0 - i * 0.12, seed / 10 + i * 0.31, 0.75);
    }
    w.fx.glows.add(p, 1.5, 1.5, seed, 1.5, new THREE.Color(1, 0.6, 0.2));
    w.fx.glows.add(p, 6, 6, seed, 0.4, EMBER);
  }
  w.fx.trail(time, path, { rate: 90, life: 0.7, size: 0.95, grow: 0.3, color: EMBER, alpha: 0.8, seed, additive: true, jitter: 0.25 });
  w.fx.trail(time, path, { rate: 38, life: 1.7, size: 0.8, grow: 2.6, color: SMOKE, alpha: 0.42, seed: seed + 3, rise: 1.4 });
  return p;
}

function impact(w, time, t0, pos, seed, { dir = V(0, 0.2, 1), floor = -1, size = 1 } = {}) {
  w.fx.debris(time, t0, pos, { n: 34, seed, speed: 9 * size, up: 12 * size, size: 1.2 * size, floor, dir });
  w.fx.sparks(time, t0, pos, { n: 90, seed: seed + 1, speed: 19 * size, up: 15 * size });
  w.fx.burst(time, t0, pos, { n: 34, seed: seed + 2, speed: 13 * size, up: 9 * size, size: 1.7 * size, color: STONE_DUST, life: 2.4, alpha: 0.32, dir });
  const age = time - t0;
  if (age > 0 && age < 0.45) w.fx.glows.add(pos, 17 * size, 17 * size, 0.3, 1.3 * (1 - age / 0.45) ** 2, new THREE.Color(1, 0.55, 0.2));
  if (age > 0 && age < 0.6) w.fx.light(pos, 1500 * (1 - age / 0.6) ** 2, 60);
}

/** Catapult pose for a shot fired at t0 (the arm lets go RELEASE seconds into the throw). */
const RELEASE = 0.42;
const sling = (i) => V(CATAPULTS[i].x, groundY(CATAPULTS[i].x, CATAPULTS[i].z) + 9.5, CATAPULTS[i].z - 1);

// ── Riders ─────────────────────────────────────────────────

const RIDERS = wedge(120);

/** Draw the wedge with its leader at track distance `s`. litOf(rider): torch 0..1; cam: for the real lights. */
function ride(w, time, s, { speed = 20, litOf = () => 1, cam = null, still = false, skip = null, leader = 'charge', dust = true, leaderSide = 0 } = {}) {
  const gait = (speed / 13.5);
  const lights = [];
  for (const r of RIDERS) {
    if (skip && skip(r)) continue;
    const { p, d } = onTrack(s - r.lag, r.side);
    const m = stand(p, d, 1.0);
    const phase = still ? r.seed * 5 : time * gait + r.seed * 5;
    const marks = w.crowd.add(still ? `${r.kind}.wait` : r.kind, phase, m, r.tint);
    const lit = litOf(r);
    const hand = marks.handslotl.clone().applyMatrix4(m);
    w.fx.torch(hand, { x: still ? 0 : 0.25 * d.z, z: still ? 0 : -0.25 * d.x }, r.seed, { lit, ground: { y: p.y, normal: groundNormal(p.x, p.z, 3) } });
    if (lit > 0 && cam) lights.push([hand.distanceTo(cam), hand, lit]);
    if (dust && !still && r.seed < 0.55) {
      w.fx.trail(time, (tt) => onTrack(s - r.lag - 2 - speed * (time - tt), r.side).p, { rate: 7, life: 1.3, size: 0.8, grow: 2.4, color: DUST, alpha: 0.24, seed: Math.floor(r.seed * 9999), rise: 1.1 });
    }
  }
  let borin = null;
  if (leader) {
    const { p, d } = onTrack(s, leaderSide);
    w.borin.root.visible = true;
    const m = stand(p, d, 1.12);
    borin = { ...w.borin.pose(still ? time : time * gait, leader, m, still), pos: p, dir: d };
    if (leader === 'charge') {
      w.fx.torch(borin.hand, { x: 0.25 * d.z, z: -0.25 * d.x }, 0.77, { size: 1.25, pool: 7, ground: { y: p.y, normal: groundNormal(p.x, p.z, 3) } });
      if (cam) lights.push([0, borin.hand, 1.3]);
      if (dust) w.fx.trail(time, (tt) => onTrack(s - 2 - speed * (time - tt), leaderSide).p, { rate: 16, life: 1.2, size: 0.8, grow: 2.2, color: DUST, alpha: 0.3, seed: 4242, rise: 1.1 });
    }
  }
  lights.sort((a, b) => a[0] - b[0]).slice(0, 6).forEach(([, p, l]) => w.fx.light(V(p.x, p.y + 1.6, p.z), 42 * l, 22));
  return borin;
}

// ── Shot 7: the flank ──────────────────────────────────────

/** Troops in the path of the charge; each one is swept up when the wedge reaches it. */
const FLANK = (() => {
  const rand = rng(107);
  return Array.from({ length: 84 }, (_, i) => {
    const s = LENGTH - 62 + Math.floor(i / 9) * 3.1 + rand.range(-0.8, 0.8);
    const side = ((i % 9) - 4) * 2.7 + rand.range(-0.7, 0.7);
    return {
      s, side, kind: rand.pick(['swordman', 'warrior', 'swordman', 'warrior', 'bowman']), seed: rand() * 2, tint: tint(rand),
      vx: rand.range(7, 15), vy: rand.range(6.5, 13.5), vs: rand.range(-7, 7) + side * 0.35, spin: rand.range(3, 9) * (rand() < 0.5 ? -1 : 1),
      axis: V(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(), id: i,
    };
  });
})();
const HIT_S0 = LENGTH - 68; // leader's track distance at t = 0 of shot 7 (story time)
const HIT_SPEED = 21;

function flank(w, time) {
  for (const f of FLANK) {
    const { p, d } = onTrack(f.s, f.side);
    const arrival = (f.s - HIT_S0 + Math.abs(f.side) * 0.5 - 2.2) / HIT_SPEED;
    const age = time - arrival;
    if (age <= 0) {
      const back = d.clone().negate();
      const near = clamp(1 - (arrival - time) / 0.6);
      w.crowd.add(near > 0.5 && f.kind !== 'bowman' ? `${f.kind}.run` : `${f.kind}.walk`, time + f.seed, stand(p, near > 0.5 ? d : back, 1), f.tint);
      continue;
    }
    const g = 21;
    const fly = (2 * f.vy) / g;
    const q = Math.min(age, fly);
    const right = V(-d.z, 0, d.x);
    const pos = p.clone().addScaledVector(d, f.vx * q).addScaledVector(right, f.vs * q);
    const land = groundY(pos.x, pos.z);
    pos.y = Math.max(land, lerp(p.y, land, q / fly) + f.vy * q - 0.5 * g * q * q);
    const m = stand(pos, d.clone().negate(), 1);
    if (age < fly) {
      const mid = V(0, 1.2, 0);
      const spin = new THREE.Matrix4().makeRotationAxis(f.axis, f.spin * q * (1 - 0.25 * (q / fly)));
      m.multiply(new THREE.Matrix4().makeTranslation(mid.x, mid.y, mid.z)).multiply(spin).multiply(new THREE.Matrix4().makeTranslation(-mid.x, -mid.y, -mid.z));
    }
    w.crowd.add(`${f.kind}.fall`, age < fly ? 0.25 : 0.25 + (age - fly) * 1.6, m, f.tint);
    if (f.id % 2 === 0) w.fx.burst(time, arrival, V(p.x, p.y + 0.4, p.z), { n: 7, seed: f.id + 300, speed: 6, up: 4, size: 1, color: DUST, life: 1.1, alpha: 0.4, dir: d });
    // the game's reward: every critter that falls drops coins
    const rand = rng(f.id + 900);
    for (let k = 0; k < 2; k++) {
      const v = V(d.x * rand.range(3, 9) + rand.range(-5, 5), rand.range(8, 15), d.z * rand.range(3, 9) + rand.range(-5, 5));
      const c = V(p.x + v.x * age, p.y + 1.4 + v.y * age - 10 * age * age, p.z + v.z * age);
      if (c.y < groundY(c.x, c.z)) continue;
      w.fx.coins.add(new THREE.Matrix4().compose(c, new THREE.Quaternion().setFromAxisAngle(V(rand(), rand(), rand()).normalize(), age * 14), V(1, 1, 1)));
    }
  }
}

/** Slow motion: story time as a function of shot time. */
const slowClock = (t) => {
  // full speed until 0.55, then 0.32x, speeding up again at the end
  let s = 0;
  const step = 1 / 240;
  for (let q = 0; q < t; q += step) s += step * lerp(1, 0.32, smooth(0.45, 0.75, q) * (1 - 0.6 * smooth(1.35, 1.75, q)));
  return s;
};

// ── The shots ──────────────────────────────────────────────

const LIST = [
  {
    id: 's1_kronenfels', duration: 3.6, mood: 'golden', shadow: [[-10, 8, 60], 125],
    shade: (t) => 1 - smooth(0, 0.7, t),
    update(w, t) {
      w.catapults.forEach((c, i) => c.pose(t - [1.1, 0.2, 9, 1.9][i]));
      boulder(w, t, 0.2 + RELEASE, 2.4, sling(1), V(-23, 24, 26), 34, 11);
      impact(w, t, 0.2 + RELEASE + 2.4, V(-23, 24, 27), 12, { floor: 9 });
      boulder(w, t, 1.1 + RELEASE, 2.6, sling(0), V(-36, 10, 22), 34, 14);
      marchColumn(w, t, { head: 56 });
      camp(w, t);
      ram(w, t, 86 - t * 1.4);
      defend(w, t);
      arrowRain(w, t, { rate: 30 });
      raftAt(w, t, -34, 92 - t * 1.2, 0, 0.25);
    },
    camera: timed(handheld(keys([
      { t: 0, pos: [-124, 5.5, 128], look: [-22, 17, 20], fov: 34 },
      { t: 1.8, pos: [-106, 17, 116], look: [-14, 19, 22], fov: 35 },
      { t: 3.6, pos: [-84, 33, 104], look: [-6, 19, 26], fov: 37 },
    ], { ease: 'smooth' }), { amount: 0.05, roll: 0.15 })),
  },
  {
    id: 's2_ram', duration: 2.4, mood: 'golden', shadow: [[0, 7, 78], 34],
    update(w, t) {
      w.catapults.forEach((c, i) => c.pose(t - [0.1, 1.2, 0.5, 9][i]));
      boulder(w, t, 0.5 + RELEASE, 2.4, sling(2), V(20, 24, 26), 32, 21);
      boulder(w, t, 0.1 + RELEASE, 2.4, sling(0), V(-20, 26, 26), 36, 23);
      const z = 92 - t * 2.1;
      ram(w, t + 4, z);
      escort(w, t, z);
      for (const s of COLUMN) {
        const sz = z + 8.5 + s.row * 2.8 + s.dz;
        if (sz > 156) continue;
        w.crowd.add(`${s.kind}.walk`, t * 1.25 + s.seed, stand2(V(s.x, deckY(sz), sz), NORTH, s.scale), s.tint);
      }
      camp(w, t);
      arrowRain(w, t, { rate: 40, up: false });
      for (let i = 0; i < 5; i++) { // arrows that hit the roof of the ram
        const t0 = 0.25 + i * 0.4;
        w.fx.arrow(V(-3 + i * 1.5, 17, 40), V(-1 + i * 0.5, deckY(z) + 3.0 - Math.abs(-1 + i * 0.5) * 0.9, z - 1.5 + i * 0.7), (t - t0) / 0.7, 2.5);
      }
      raftAt(w, t, -34, 88, 0, 0.25);
    },
    camera(w, t) {
      const z = 92 - t * 2.1;
      return handheld(() => ({ pos: [-4.7 + t * 0.35, deckY(z) + 1.35 + t * 0.12, z - 10.6 + t * 1.0], look: [0.55, deckY(z) + 2.35, z + 1], fov: 47, focus: 9.5, blur: 0.006 }), { amount: 0.09, speed: 2.4, roll: 0.7 })(t);
    },
  },
  {
    id: 's3_catapult', duration: 2.4, mood: 'copper', shadow: [[14, 5, 150], 70],
    update(w, t) {
      w.catapults.forEach((c, i) => c.pose(t - [0.9, 0.55, 0.1, 9][i]));
      const T = 1.5;
      const t0 = 0.1 + RELEASE;
      const hit = V(15, 13.5, WALL_LINE + 2.2);
      boulder(w, t, t0, T, sling(2), hit, 19, 31);
      impact(w, t, t0 + T, hit, 32, { size: 1.15 });
      boulder(w, t, 0.55 + RELEASE, 2.0, sling(1), V(-22, 25, 25), 32, 34);
      marchColumn(w, t + 5, { head: 58 });
      camp(w, t);
      ram(w, t, 60);
      defend(w, t);
      arrowRain(w, t);
      raftAt(w, t, -27, 60, 0, 0.12);
      w.fx.light(V(37, 11, 194), 230 * (1 - smooth(0.9, 1.6, t)), 46, 0xffa060); // the fires of the camp behind the camera
    },
    camera: timed(handheld((t) => {
      const t0 = 0.1 + RELEASE;
      const u = clamp((t - t0) / 1.5);
      const b = flight(sling(2), V(15, 13.5, WALL_LINE + 2.2), 19, u);
      const c = EASE.smooth(clamp((t - 0.25) / 1.75));
      // starts low behind the engine, takes off with the boulder and stays behind it
      const pos = V(lerp(38, 33, c), lerp(6.5, 31, c) , lerp(203, 86, c));
      const look = V(lerp(27, 13, c), lerp(13, 13, c) + (b.y - 13) * 0.72 * (1 - smooth(0.6, 1, u)), lerp(180, WALL_LINE, c));
      const shake = Math.max(0, 1 - Math.abs(t - t0 - 1.62) / 0.4) * 0.35;
      return { pos: [pos.x + Math.sin(t * 71) * shake, pos.y + Math.sin(t * 93) * shake, pos.z], look: look.toArray(), fov: 46 };
    }, { amount: 0.08, speed: 1.6 })),
  },
  {
    id: 's4_wall', duration: 2.4, mood: 'copper', shadow: [[-6, 12, 52], 42],
    update(w, t) {
      w.catapults.forEach((c, i) => c.pose(t - [0.2, 9, 1.0, 0.6][i]));
      boulder(w, t, -0.35, 2.3, sling(1), V(-9, 30, 16), 30, 41);
      boulder(w, t, 0.75, 2.6, sling(2), V(22, 24, 26), 34, 43);
      marchColumn(w, t + 5, { head: 60 });
      for (let i = 0; i < 12; i++) { // the first ranks hammer at the gate
        const x = ((i % 4) - 1.5) * 2.4;
        const z = 45.6 + Math.floor(i / 4) * 2.3;
        w.crowd.add(i % 2 ? 'swordman.hit' : 'warrior.hit', t + i * 0.31, stand2(V(x, deckY(z), z), NORTH, 1));
      }
      camp(w, t);
      ram(w, t, 56 + Math.sin(t * 4) * 0.5);
      defend(w, t + 0.4);
      arrowRain(w, t, { rate: 60 });
      raftAt(w, t, -20, 60.4 - t * 1.25, smooth(0.35, 1.05, t) ** 1.6, 0);
      for (let i = 0; i < 9; i++) { // the first boarders run across
        const go = (t - 1.1 - i * 0.12) * 8.5;
        if (go < 0) continue;
        const z = Math.max(41.6 + Math.floor(i / 3) * 1.6, w.raft.position.z - 5 - go);
        const u = clamp((w.raft.position.z - 5 - z) / 11.6);
        w.crowd.add(i % 2 ? 'warrior.run' : 'swordman.run', t + i * 0.21, stand2(V(-20 + ((i % 3) - 1) * 1.6, w.raft.position.y + 16.85 - 11.6 * u * 0.12, z), NORTH, 1));
      }
      w.fx.light(V(-14, 21, 49), 110, 30, 0xffa868);
      w.fx.burst(t, 1.02, V(-20, 16.2, 42), { n: 18, seed: 44, speed: 6, up: 4, size: 1.2, color: STONE_DUST, life: 1.2 });
      w.fx.light(V(-12, 22, 37), 26, 18, 0xffb080);
    },
    camera: timed(handheld(keys([
      { t: 0, pos: [-7.6, 21.8, 29.6], look: [-13.5, 15.6, 52], fov: 52 },
      { t: 2.4, pos: [-9.6, 20.4, 30.6], look: [-17.5, 15.2, 50], fov: 48 },
    ], { ease: 'linear' }), { amount: 0.07, speed: 2, roll: 0.5 })),
  },
  {
    id: 's5_borin', duration: 1.8, mood: 'dusk', shadow: [[322, 66, 136], 40],
    update(w, t) {
      const lit = (r) => smooth(0, 0.22, t - 0.25 - r.lag * 0.018 - Math.abs(r.side) * 0.035);
      ride(w, t, 33, { still: true, speed: 0, leader: 'horn', litOf: lit, cam: V(300, 66, 140), dust: false, skip: (r) => r.lag > 62 });
      const b = onTrack(33, 0).p;
      w.fx.light(V(b.x - 5.5, b.y + 5, b.z + 3), 42, 20, 0xffb080);
    },
    camera(w, t) {
      const { p, d } = onTrack(33, 0);
      const r = V(-d.z, 0, d.x);
      const u = EASE.smooth(t / 1.8);
      const pos = p.clone().addScaledVector(d, lerp(8.8, 7.4, u)).addScaledVector(r, lerp(-4.2, -3.2, u));
      return handheld(() => ({ pos: [pos.x, groundY(pos.x, pos.z) + 2.5, pos.z], look: [p.x + r.x * 0.9, p.y + 3.55, p.z + r.z * 0.9], fov: 41, focus: 9.6, blur: 0.0065 }), { amount: 0.04, speed: 1.2 })(t);
    },
  },
  {
    id: 's6_charge', duration: 3.0, mood: 'dusk', shadow: [[238, 40, 150], 70],
    update(w, t) {
      const s = 58 + t * 21;
      const side = t < 1.5;
      const cam = side ? onTrack(s + 6, -16).p : onTrack(s - 10, 0).p;
      ride(w, t, s, { speed: 21, cam });
      if (!side) {
        camp(w, t);
        raftAt(w, t, -20, 57.4, 1, 0);
        marchColumn(w, t + 6, { head: 58 });
      } else raftAt(w, t, -20, 57.4, 1, 0);
    },
    camera(w, t) {
      const s = 58 + t * 21;
      if (t < 1.5) { // beside the wedge, low, falling back along it
        const u = t / 1.5;
        const { p } = onTrack(s + lerp(9, 1, u), lerp(-13.5, -15, u));
        const look = onTrack(s - lerp(1, 7, u), 0).p;
        return handheld(() => ({ pos: [p.x, groundY(p.x, p.z) + lerp(1.5, 2.6, u), p.z], look: [look.x, look.y + 2.5, look.z], fov: 44, focus: p.distanceTo(look), blur: 0.004 }), { amount: 0.16, speed: 3.2, roll: 1 })(t);
      }
      const u = EASE.smooth((t - 1.5) / 1.5); // above and behind Borin: the valley opens
      const { p } = onTrack(s - lerp(26, 40, u), lerp(-4, -7, u));
      const a = onTrack(s + 55, 0).p;
      return handheld(() => ({ pos: [p.x, p.y + lerp(9, 17, u), p.z], look: [a.x, a.y + lerp(7, 5, u), a.z - lerp(16, 34, u)], fov: 54 }), { amount: 0.13, speed: 2.8, roll: 0.8 })(t);
    },
  },
  {
    id: 's7_flank', duration: 1.8, mood: 'dusk', shadow: [[96, 5, 166], 46], clock: slowClock,
    update(w, t) {
      const time = slowClock(t);
      flank(w, time);
      ride(w, time, HIT_S0 + time * HIT_SPEED, { speed: HIT_SPEED, cam: onTrack(LENGTH - 52, 8).p });
      camp(w, time, { without: (s) => s.x > 44 });
      raftAt(w, time, -20, 57.4, 1, 0);
      w.fx.sparks(time, 0.36, onTrack(LENGTH - 60, 0).p.add(V(0, 1.6, 0)), { n: 60, seed: 71, speed: 12, up: 9, life: 1.3 });
    },
    camera(w, t) {
      const u = t / 1.8;
      const { p } = onTrack(LENGTH - lerp(39, 35, u), lerp(20, 16.5, u));
      const look = onTrack(LENGTH - lerp(60, 48, EASE.smooth(u)), 1).p;
      return handheld(() => ({ pos: [p.x, groundY(p.x, p.z) + lerp(3.6, 4.6, u), p.z], look: [look.x, look.y + 3.1, look.z], fov: 44, focus: p.distanceTo(look), blur: 0.004 }), { amount: 0.14, speed: 3, roll: 1 })(t);
    },
  },
  {
    id: 's8_ring', duration: 2.6, mood: 'night', shadow: [[0, 5, 20], 190],
    title: (t) => smooth(0.75, 1.35, t),
    shade: (t) => smooth(2.25, 2.6, t),
    update(w, t) {
      // two columns of riders run around the lake and meet in the north-west: the ring closes
      const front = lerp(0.6, 1.0, EASE.out(clamp(t / 1.5)));
      const n = 118;
      for (const dir of [1, -1]) {
        for (let i = 0; i < n; i++) {
          const f = front - i / n;
          if (f < 0) continue;
          const a = SLOPE_START + dir * f * Math.PI;
          const off = 9.5 + ((i * 7) % 5) * 0.9;
          const at = (q) => { const r = shoreR(q) + off; return V(Math.cos(q) * r, 0, Math.sin(q) * r); };
          const p = at(a);
          p.y = groundY(p.x, p.z);
          const d = at(a + dir * 0.01).sub(at(a)).setY(0).normalize();
          const m = stand(p, d, 1.25);
          const marks = w.crowd.add(i % 3 ? 'knightRide' : 'scoutRide', t * 1.5 + i * 0.37, m);
          const hand = marks.handslotl.clone().applyMatrix4(m);
          w.fx.torch(hand, { x: 0, z: 0 }, (i * 0.137) % 1, { size: 2.2, pool: 9, ground: { y: p.y, normal: groundNormal(p.x, p.z, 4) } });
          w.fx.glows.add(V(hand.x, hand.y + 2, hand.z), 7, 7, i * 0.1, 0.5, EMBER);
        }
      }
      marchColumn(w, t + 6, { head: 58 });
      camp(w, t, { without: (s) => s.z < 170 || s.x > 44 });
      defend(w, t);
      raftAt(w, t, -20, 57.4, 1, 0);
    },
    camera(w, t) {
      const u = EASE.out(t / 2.6);
      return { pos: [lerp(20, 0, u), lerp(350, 462, u), lerp(84, 96, u)], look: [0, 0, lerp(30, 60, u)], fov: 52, roll: lerp(-9, 0, u) };
    },
  },
];
const SLOPE_START = 0.85;

let start = 0;
export const SHOTS = LIST.map((s) => { const o = { ...s, start }; start += s.duration; return o; });
export const DURATION = start;

/** [index, time in the shot] at a moment of the film. */
export function shotAt(time) {
  let i = SHOTS.length - 1;
  while (i > 0 && time < SHOTS[i].start - 1e-6) i--;
  return [i, time - SHOTS[i].start];
}
export { GATE, TAU };
