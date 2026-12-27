/** Fire, glow, dust, sparks, arrows and debris. All of it is a function of time: nothing is simulated step by step. */

import * as THREE from 'three';
import { TAU, clamp, rng } from './util.js';

const NOISE = `
  float h21(vec2 p){ p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p){ float s = 0., a = .5; for(int i=0;i<4;i++){ s += a*vn(p); p = p*2.03+7.1; a *= .5; } return s; }`;

const FRAGMENTS = {
  flame: `
    vec2 p = vec2(vUv.x * 2. - 1., vUv.y);
    float t = uTime * 1.7 + vMisc.x * 37.;
    float n = fbm(vec2(p.x * 1.5 + vMisc.x * 91., p.y * 2.0 - t));
    float n2 = fbm(vec2(p.x * 3.5 - vMisc.x * 13., p.y * 4.0 - t * 1.8));
    float x = p.x + (n - .5) * 1.5 * p.y + (n2 - .5) * .5 * p.y;
    float w = mix(.52, .06, pow(p.y, .75)) * smoothstep(-.12, .16, p.y);
    float d = clamp(1. - abs(x) / max(w, .001), 0., 1.);
    float body = smoothstep(0., .6, d) * smoothstep(1., .5, p.y + (n - .5) * .7);
    vec3 c = mix(vec3(1.5, .17, .015), vec3(2.6, 1.0, .16), smoothstep(.1, .75, body));
    c = mix(c, vec3(3.4, 2.5, 1.2), smoothstep(.6, 1., body * (1.15 - p.y)));
    gl_FragColor = vec4(c * body * vMisc.y, 1.);`,
  glow: `
    float r = length(vUv * 2. - 1.);
    float g = pow(max(0., 1. - r), 2.6) * (.88 + .12 * sin(uTime * 13. + vMisc.x * 40.) * sin(uTime * 7.3 + vMisc.x * 90.));
    gl_FragColor = vec4(vColor * g * vMisc.y, 1.);`,
  puff: `
    vec2 q = vUv * 2. - 1.;
    float r = length(q);
    float n = fbm(q * 1.4 + vMisc.x * 53.);
    float a = smoothstep(1., .1, r + (n - .5) * 1.1) * vMisc.y;
    float light = .72 + .5 * smoothstep(-.8, .9, q.y + (n - .5));
    gl_FragColor = vec4(vColor * light, a);`,
};

/** Batch of camera-facing quads (or quads lying on the ground with `flat`). */
class Quads {
  constructor(scene, kind, max, { additive = true, flat = false, order = 10 } = {}) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.max = max;
    const attr = (name, n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * n), n); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
    this.aPos = attr('aPos', 3);
    this.aSize = attr('aSize', 3); // half width, height, rotation
    this.aMisc = attr('aMisc', 2); // seed, strength
    this.aColor = attr('aColor', 3);
    if (flat) this.aNormal = attr('aNormal', 3);
    const centered = kind !== 'flame';
    this.material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: additive ? THREE.CustomBlending : THREE.NormalBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation,
      uniforms: { uTime: { value: 0 } },
      vertexShader: `
        attribute vec3 aPos; attribute vec3 aSize; attribute vec2 aMisc; attribute vec3 aColor;
        ${flat ? 'attribute vec3 aNormal;' : ''}
        varying vec2 vUv; varying vec2 vMisc; varying vec3 vColor;
        void main(){
          vUv = uv; vMisc = aMisc; vColor = aColor;
          vec2 c = vec2(position.x, ${centered ? 'position.y * 2. - 1.' : 'position.y'});
          float cs = cos(aSize.z), sn = sin(aSize.z);
          c = vec2(c.x * aSize.x, c.y * aSize.y);
          c = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
          ${flat
    ? 'vec3 u = normalize(cross(aNormal, vec3(0.,0.,1.))); vec3 v = cross(aNormal, u); vec4 mv = viewMatrix * vec4(aPos + u * c.x + v * c.y, 1.);'
    : 'vec4 mv = viewMatrix * vec4(aPos, 1.); mv.xy += c;'}
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform float uTime; varying vec2 vUv; varying vec2 vMisc; varying vec3 vColor;
        ${NOISE}
        void main(){ ${FRAGMENTS[kind]} }`,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    scene.add(this.mesh);
    this.n = 0;
  }

  begin(time) { this.n = 0; this.material.uniforms.uTime.value = time; }

  add(p, w, h, seed, strength, color = WHITE, rot = 0, normal = null) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.aPos.setXYZ(i, p.x, p.y, p.z);
    this.aSize.setXYZ(i, w, h, rot);
    this.aMisc.setXY(i, seed, strength);
    this.aColor.setXYZ(i, color.r, color.g, color.b);
    if (this.aNormal) this.aNormal.setXYZ(i, normal.x, normal.y, normal.z);
  }

  end() {
    this.mesh.geometry.instanceCount = this.n;
    for (const a of [this.aPos, this.aSize, this.aMisc, this.aColor, this.aNormal]) if (a) a.needsUpdate = true;
    this.mesh.visible = this.n > 0;
  }
}

const WHITE = new THREE.Color(1, 1, 1);
const FIRE = new THREE.Color(1, 0.42, 0.1);
const UP = new THREE.Vector3(0, 1, 0);

/** Solid instanced things that get a new matrix every frame. */
class Solids {
  constructor(scene, geometry, material, max) {
    this.mesh = new THREE.InstancedMesh(geometry, material, max);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.max = max;
    scene.add(this.mesh);
  }

  begin() { this.mesh.count = 0; }
  add(matrix) { if (this.mesh.count < this.max) this.mesh.setMatrixAt(this.mesh.count++, matrix); }
  end() { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.visible = this.mesh.count > 0; }
}

export class Fx {
  constructor(scene) {
    this.scene = scene;
    this.flames = new Quads(scene, 'flame', 1500, { order: 12 });
    this.glows = new Quads(scene, 'glow', 3500, { order: 11 });
    this.pools = new Quads(scene, 'glow', 700, { flat: true, order: 5 });
    this.pools.material.polygonOffset = true;
    this.pools.material.polygonOffsetFactor = -4;
    this.pools.material.polygonOffsetUnits = -4;
    this.puffs = new Quads(scene, 'puff', 4000, { additive: false, order: 9 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x4a3424, roughness: 0.9 });
    this.arrows = new Solids(scene, new THREE.BoxGeometry(0.07, 0.07, 1.7), wood, 900);
    const shaft = new THREE.CylinderGeometry(0.055, 0.075, 1.5, 6);
    shaft.translate(0, 0.35, 0);
    this.torches = new Solids(scene, shaft, wood, 400);
    this.chunks = new Solids(scene, new THREE.DodecahedronGeometry(0.5, 0), new THREE.MeshStandardMaterial({ color: 0x6a6670, roughness: 0.9, flatShading: true }), 500);
    this.boulders = new Solids(scene, new THREE.IcosahedronGeometry(0.62, 1), new THREE.MeshStandardMaterial({ color: 0x15100e, roughness: 1, emissive: 0xff6a1c, emissiveIntensity: 2.4, flatShading: true }), 20);
    const coin = new THREE.CylinderGeometry(0.3, 0.3, 0.08, 14);
    this.coins = new Solids(scene, coin, new THREE.MeshStandardMaterial({ color: 0xffc93c, roughness: 0.25, metalness: 0.85, emissive: 0xb06a00, emissiveIntensity: 0.55 }), 300);
    this.all = [this.flames, this.glows, this.pools, this.puffs, this.arrows, this.torches, this.chunks, this.boulders, this.coins];
    /** Fires that burn all the time: {pos, size, seed}. */
    this.fires = [];
    this.lights = Array.from({ length: 7 }, () => { const l = new THREE.PointLight(0xff8a3a, 0, 26, 1.6); scene.add(l); return l; });
  }

  /** Show or hide everything that must not be part of a depth or reflection pass. */
  begin(time) {
    this.time = time;
    this.lightCount = 0;
    for (const a of this.all) a.begin(time);
    for (const f of this.fires) this.fire(f.pos, f.size, f.seed);
  }

  end() {
    for (const a of this.all) a.end();
    for (let i = this.lightCount; i < this.lights.length; i++) this.lights[i].intensity = 0;
  }

  light(p, intensity, distance = 26, color = 0xff8a3a) {
    const l = this.lights[this.lightCount++];
    if (!l) return;
    l.position.copy(p);
    l.color.set(color);
    l.distance = distance;
    l.intensity = intensity * (0.92 + 0.08 * Math.sin(this.time * 17 + p.x));
  }

  fire(p, size, seed, strength = 1) {
    this.flames.add(p, size * 0.62, size * 1.5, seed, strength);
    this.glows.add(new THREE.Vector3(p.x, p.y + size * 0.45, p.z), size * 2.4, size * 2.4, seed, 0.2 * strength, FIRE);
  }

  /** Hand torch with its light on the ground (`ground`: {y, normal}); lit: 0..1. */
  torch(p, tilt, seed, { lit = 1, ground = null, size = 1, pool = 5.5 } = {}) {
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(tilt.x, 0, tilt.z));
    m.setPosition(p);
    this.torches.add(m);
    if (lit <= 0) return;
    const tip = new THREE.Vector3(0, 1.0, 0).applyMatrix4(m);
    this.fire(tip, 0.72 * size * (0.4 + 0.6 * lit), seed, lit);
    if (ground) this.pools.add(new THREE.Vector3(p.x, ground.y + 0.3, p.z), pool, pool, seed, 0.1 * lit, FIRE, 0, ground.normal);
  }

  /** Cloud that bursts at time t0. */
  burst(t, t0, pos, { n = 24, seed = 1, speed = 8, up = 5, life = 1.8, size = 2.2, grow = 2.2, color, alpha = 0.55, spread = 1, dir = null } = {}) {
    const age = t - t0;
    if (age <= 0 || age > life) return;
    const rand = rng(seed);
    for (let i = 0; i < n; i++) {
      const a = rand() * TAU;
      const v = speed * (0.25 + 0.75 * rand());
      const l = life * (0.55 + 0.45 * rand());
      const s0 = size * (0.6 + 0.8 * rand());
      const vy = up * (0.2 + 0.8 * rand());
      const sd = rand();
      if (age > l) continue;
      const k = (1 - Math.exp(-2.6 * age)) / 2.6; // air drag
      const r0 = size * 0.9 * rand();
      const p = new THREE.Vector3(pos.x + Math.cos(a) * (r0 + v * k * spread), pos.y + (rand() - 0.4) * size + vy * k + 0.3 * age, pos.z + Math.sin(a) * (r0 + v * k * spread));
      if (dir) p.addScaledVector(dir, k * v);
      const u = age / l;
      this.puffs.add(p, s0 * (1 + grow * u), s0 * (1 + grow * u), sd, alpha * (1 - u) ** 1.4 * clamp(age * 14), color, sd * TAU + u);
    }
  }

  /** Dust or smoke behind something that moves along `path(time)`. */
  trail(t, path, { rate = 14, life = 1.4, size = 1, grow = 2.5, color, alpha = 0.4, seed = 1, rise = 1.2, jitter = 0.5, from = -1e9, to = 1e9, additive = false } = {}) {
    const first = Math.ceil((t - life) * rate);
    const last = Math.floor(t * rate);
    for (let k = first; k <= last; k++) {
      const born = k / rate;
      if (born < from || born > to) continue;
      const rand = rng(seed * 7919 + k);
      const u = (t - born) / life;
      const p = path(born);
      if (!p) continue;
      const q = new THREE.Vector3(p.x + rand.range(-jitter, jitter), p.y + rise * (t - born) + rand.range(-jitter, jitter) * 0.4, p.z + rand.range(-jitter, jitter));
      const s = size * rand.range(0.7, 1.3) * (1 + grow * u);
      if (additive) this.glows.add(q, s, s, rand(), alpha * (1 - u) ** 2, color);
      else this.puffs.add(q, s, s, rand(), alpha * (1 - u) ** 1.3 * clamp(u * 8), color, rand() * TAU);
    }
  }

  /** Glowing splinters that fly off at t0. */
  sparks(t, t0, pos, { n = 40, seed = 3, speed = 16, up = 12, life = 1.1, color = FIRE, size = 0.35 } = {}) {
    const age = t - t0;
    if (age <= 0 || age > life) return;
    const rand = rng(seed);
    for (let i = 0; i < n; i++) {
      const a = rand() * TAU;
      const v = speed * (0.2 + 0.8 * rand());
      const l = life * (0.4 + 0.6 * rand());
      const vy = up * (0.1 + 0.9 * rand());
      if (age > l) continue;
      const p = new THREE.Vector3(pos.x + Math.cos(a) * v * age, pos.y + vy * age - 11 * age * age, pos.z + Math.sin(a) * v * age);
      this.glows.add(p, size, size, rand(), 3.2 * (1 - age / l), color);
    }
  }

  /** Stones that break out at t0; `floor`: height where they come to rest. */
  debris(t, t0, pos, { n = 26, seed = 5, speed = 11, up = 13, size = 1, floor = -2, dir = null } = {}) {
    const age = t - t0;
    if (age <= 0) return;
    const rand = rng(seed);
    const m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      const a = rand() * TAU;
      const v = speed * (0.2 + 0.8 * rand());
      const vy = up * (0.15 + 0.85 * rand());
      const s = size * (0.3 + rand() ** 2 * 1.4);
      const axis = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
      const spin = rand.range(3, 11);
      const g = 19;
      const hit = (vy + Math.sqrt(vy * vy + 2 * g * Math.max(0, pos.y - floor))) / g;
      const q = Math.min(age, hit);
      const r0 = size * 2.2 * rand(); // the pieces do not start in a single point
      const p = new THREE.Vector3(pos.x + Math.cos(a) * (r0 + v * q), pos.y + (rand() - 0.5) * size * 2 + vy * q - 0.5 * g * q * q, pos.z + Math.sin(a) * (r0 + v * q));
      if (dir) p.addScaledVector(dir, v * q);
      m.compose(p, new THREE.Quaternion().setFromAxisAngle(axis, spin * q), new THREE.Vector3(s, s, s));
      this.chunks.add(m);
    }
  }

  /** Arrow on its way from a to b, u = 0..1 of the flight; sticks in the target afterwards. */
  arrow(a, b, u, arc) {
    if (u <= 0) return;
    const at = (w) => new THREE.Vector3().lerpVectors(a, b, w).addScaledVector(UP, arc * 4 * w * (1 - w));
    const k = Math.min(u, 1);
    const p = at(k);
    const d = at(Math.min(1, k + 0.02)).sub(at(Math.min(0.98, k)));
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize());
    this.arrows.add(new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)));
  }
}
