/**
 * Camera rig: shots describe the camera as a function of shot time
 * `t` (seconds) that returns a pose; the rig applies it every frame through
 * `world.setCameraDriver()` (the same hook the game's ruler mode uses).
 *
 * A pose: {pos:[x,y,z], look:[x,y,z], fov?:deg, roll?:deg, focus?:number, floor?:number}
 * (focus: depth-of-field distance; 'look' = focus on the look-at point;
 * floor: least height of the camera above the ground).
 */

import * as THREE from 'three';
import { groundHeight } from '/js/world/scene/ground.js';

const DEG = Math.PI / 180;
/** The camera never gets closer to the ground than this (a shot can go lower with `floor` in its pose). */
const FLOOR = 0.12;
const TILE_TOP = 0.3;

export const EASE = {
  linear: (u) => u,
  in: (u) => u * u * u,
  out: (u) => 1 - (1 - u) ** 3,
  inOut: (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
  // softer start and end than inOut (for long glides)
  smooth: (u) => u * u * (3 - 2 * u),
};

const v3 = (a) => (a.isVector3 ? a.clone() : new THREE.Vector3(...a));
const arr = (v) => [v.x, v.y, v.z];

/** Catmull-Rom point between p1 and p2 (p0, p3 neighbors), u in [0, 1]. */
function catmull(p0, p1, p2, p3, u) {
  const u2 = u * u;
  const u3 = u2 * u;
  return new THREE.Vector3(
    0.5 * (2 * p1.x + (-p0.x + p2.x) * u + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * u3),
    0.5 * (2 * p1.y + (-p0.y + p2.y) * u + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * u2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * u3),
    0.5 * (2 * p1.z + (-p0.z + p2.z) * u + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * u2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * u3),
  );
}

/**
 * Keyframed camera move. Keys: [{t, pos, look, fov?, roll?, focus?}], sorted by t.
 * Position and look-at follow smooth splines through the keys; the whole move
 * is time-eased (`ease`, default inOut: gentle start and stop).
 * @returns {(t:number) => object} pose function
 */
export function keys(list, { ease = 'inOut' } = {}) {
  const k = list.map((x) => ({ ...x, pos: v3(x.pos), look: v3(x.look) }));
  const t0 = k[0].t;
  const t1 = k[k.length - 1].t;
  const e = typeof ease === 'function' ? ease : EASE[ease];
  const lerpNum = (a, b, u) => (a == null ? b : b == null ? a : a + (b - a) * u);
  return (t) => {
    if (k.length === 1) return pose(k[0]);
    const span = t1 - t0 || 1;
    const tt = t0 + e(THREE.MathUtils.clamp((t - t0) / span, 0, 1)) * span;
    let i = 0;
    while (i < k.length - 2 && tt > k[i + 1].t) i++;
    const a = k[i];
    const b = k[i + 1];
    const u = THREE.MathUtils.clamp((tt - a.t) / (b.t - a.t || 1), 0, 1);
    const p0 = k[Math.max(0, i - 1)];
    const p3 = k[Math.min(k.length - 1, i + 2)];
    return {
      pos: arr(catmull(p0.pos, a.pos, b.pos, p3.pos, u)),
      look: arr(catmull(p0.look, a.look, b.look, p3.look, u)),
      fov: lerpNum(a.fov, b.fov, u),
      roll: lerpNum(a.roll, b.roll, u),
      focus: typeof a.focus === 'number' && typeof b.focus === 'number' ? lerpNum(a.focus, b.focus, u) : (a.focus ?? b.focus),
    };
  };
}

function pose(k) {
  return { pos: arr(k.pos), look: arr(k.look), fov: k.fov, roll: k.roll, focus: k.focus };
}

/**
 * Circle around a point.
 * @param {{center:number[], radius:number|[number,number], height:number|[number,number],
 *          from:number, to:number, duration:number, lookHeight?:number|[number,number], fov?:number, ease?:string}} o
 *   angles in degrees (0 = camera south of the center, i.e. the game's view direction),
 *   [a, b] values change from a to b over the move
 */
export function orbit(o) {
  const e = EASE[o.ease || 'smooth'];
  const val = (x, u) => (Array.isArray(x) ? x[0] + (x[1] - x[0]) * u : x);
  return (t) => {
    const u = e(THREE.MathUtils.clamp(t / o.duration, 0, 1));
    const ang = (o.from + (o.to - o.from) * u) * DEG;
    const rad = val(o.radius, u);
    const c = o.center;
    return {
      pos: [c[0] + Math.sin(ang) * rad, c[1] + val(o.height, u), c[2] + Math.cos(ang) * rad],
      look: [c[0], c[1] + val(o.lookHeight ?? 0, u), c[2]],
      fov: val(o.fov ?? 40, u),
    };
  };
}

/**
 * Smooth value noise in [-1, 1] (handheld shake), deterministic per seed.
 */
export function noise(t, seed = 1) {
  const h = (n) => {
    const x = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
    return (x - Math.floor(x)) * 2 - 1;
  };
  const i = Math.floor(t);
  const f = t - i;
  const s = f * f * (3 - 2 * f);
  return h(i) * (1 - s) + h(i + 1) * s;
}

/**
 * Add a subtle handheld shake to a pose function.
 * @param {(t:number) => object} fn
 * @param {{amount?:number, speed?:number, roll?:number}} [o]  amount in world units, roll in degrees
 */
export function handheld(fn, { amount = 0.03, speed = 0.6, roll = 0.4 } = {}) {
  return (t, c) => {
    const p = fn(t, c);
    if (!p) return p;
    const s = t * speed;
    return {
      ...p,
      pos: [p.pos[0] + noise(s, 1) * amount, p.pos[1] + noise(s, 2) * amount * 0.6, p.pos[2] + noise(s, 3) * amount],
      look: [p.look[0] + noise(s, 4) * amount * 0.5, p.look[1] + noise(s, 5) * amount * 0.3, p.look[2] + noise(s, 6) * amount * 0.5],
      roll: (p.roll ?? 0) + noise(s, 7) * roll,
    };
  };
}

/** Play pose functions one after another: [[untilT, fn], ...] (fn gets time relative to its start). */
export function sequence(parts) {
  return (t, c) => {
    let start = 0;
    for (const [until, fn] of parts) {
      if (t < until) return fn(t - start, c);
      start = until;
    }
    const [, last] = parts[parts.length - 1];
    return last(t - (parts.length > 1 ? parts[parts.length - 2][0] : 0), c);
  };
}

/**
 * Chase camera in the style of the game's ruler mode: rides behind a critter,
 * looks ahead of it, follows with smoothing. Stateful: call with increasing t.
 * @param {() => ({position:object, yaw:number}|null)} poseOf  e.g. () => app.critters.poseOf(cid)
 * @param {{back?:number, height?:number, ahead?:number, lookY?:number, rate?:number, side?:number, fov?:number}} [o]
 *   the game's ruler mode uses back 3, height 2.2, ahead 4, lookY 0.6, rate 6
 */
export function chase(poseOf, { back = 3, height = 2.2, ahead = 4, lookY = 0.6, rate = 6, side = 0, fov = 50 } = {}) {
  let pos = null;
  let look = null;
  let lastT = null;
  let lastGoal = null;
  return (t) => {
    const pose = poseOf();
    let goal = lastGoal;
    if (pose) {
      const fx = Math.sin(pose.yaw);
      const fz = Math.cos(pose.yaw);
      const p = pose.position;
      goal = {
        pos: new THREE.Vector3(p.x - fx * back + fz * side, p.y + height, p.z - fz * back - fx * side),
        look: new THREE.Vector3(p.x + fx * ahead, p.y + lookY, p.z + fz * ahead),
      };
      lastGoal = goal;
    }
    if (!goal) return null;
    const dt = lastT == null ? 1 : Math.max(0, t - lastT);
    lastT = t;
    const k = pos ? 1 - Math.exp(-rate * dt) : 1;
    pos = pos ? pos.lerp(goal.pos, k) : goal.pos.clone();
    look = look ? look.lerp(goal.look, k) : goal.look.clone();
    return { pos: arr(pos), look: arr(look), fov };
  };
}

/** Applies poses to the world camera each frame. */
export class CameraRig {
  constructor(world, look) {
    this.world = world;
    this.look = look;
    this.fn = null;
    this.t = 0;
    this.ctx = null;
    this._smoothFocus = null;
    /** Vertical formats widen the vertical field of view so the width of the scene stays usable. */
    this.fovScale = 1;
    this._driver = () => this.apply();
  }

  /** Drive the camera with a pose function (null hands the camera back to the map controls). */
  use(fn, ctx) {
    this.fn = fn;
    this.ctx = ctx;
    this.world.setCameraDriver(fn ? this._driver : null);
  }

  apply() {
    if (!this.fn) return;
    const p = this.fn(this.t, this.ctx);
    if (!p) return;
    const cam = this.world.camera;
    const [x, y, z] = p.pos;
    cam.position.set(x, Math.max(y, TILE_TOP + groundHeight(x, z) + (p.floor ?? FLOOR)), z);
    const look = new THREE.Vector3(...p.look);
    cam.up.set(0, 1, 0);
    cam.lookAt(look);
    if (p.roll) cam.rotateZ(p.roll * DEG);
    const fov = p.fov ? p.fov * this.fovScale : 0;
    if (fov && cam.fov !== fov) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    this.world.controls.target.copy(look);
    if (p.focus != null && this.look.bokeh.enabled) {
      const f = p.focus === 'look' ? cam.position.distanceTo(look) : p.focus;
      this.look.bokeh.uniforms.focus.value = f;
    }
  }
}
