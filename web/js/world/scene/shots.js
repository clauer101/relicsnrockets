/**
 * Shots layer (F16): the projectiles of the towers, instanced.
 *
 * Every node of projectiles.glb (lib/projectiles.js) becomes one InstancedMesh,
 * so all shots of a kind cost one draw call. The instances are rewritten every
 * frame: a shot flies from its tower's projectile origin to the target
 * critter's visual center; if the target is gone it finishes at its last place.
 * The material name in the GLB picks the look: solid (lit), glow (additive),
 * soft (half transparent).
 *
 * A splash tower's shot of a kind with an `explosion` in config/shots.yaml bursts where it arrives:
 * one procedural glow per burst, growing and fading over its duration.
 */

import * as THREE from 'three';
import { hexKey } from '../../lib/hex.js';
import {
  BEAM_MIN_MS, SPRAY_MIN_MS, projectileFor, newFlight, sameShot, feedFlight, endFlight, advanceFlight,
  flightPoint, flightDirection, releasedProgress,
} from '../../lib/projectiles.js';

export const PROJECTILES_URL = '/assets/3d_high/projectiles/projectiles.glb';

const MIN_CAPACITY = 16;
const BOOM_CAPACITY = 128; // explosions on screen at once; further ones are not drawn
const WAVE_ARCS = 3;
const WAVE_GAP = 0.18; // flight progress between two arcs
const FLICKER_MS = 50;
const SPRAY_REACH_S = 0.15; // a flame cone needs this long from the nozzle to the target
const MIN_VISIBLE_MS = { flight: 0, beam: BEAM_MIN_MS, wave: BEAM_MIN_MS, spray: SPRAY_MIN_MS };
const BOOM_START = 0.3; // explosion size at birth, relative to its peak
const SPLASH_SHOT = 3; // shot_type of a tower with splash damage (battle_setup)

const _UP = new THREE.Vector3(0, 1, 0);
const _ZERO = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _spin = new THREE.Quaternion();
const _axisX = new THREE.Vector3(1, 0, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);
const _look = new THREE.Matrix4();
const _matrix = new THREE.Matrix4();
const _color = new THREE.Color();
const _WHITE = new THREE.Color(1, 1, 1);

function materialFor(name) {
  if (name === 'solid') return new THREE.MeshLambertMaterial({ vertexColors: true });
  return new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    ...(name === 'glow' ? { blending: THREE.AdditiveBlending } : { opacity: 0.6 }),
  });
}

/** q = the rotation whose +Z is `dir`, without roll. */
function facing(dir, q) {
  _look.lookAt(dir, _ZERO, _UP);
  return q.setFromRotationMatrix(_look);
}

async function loadParts(url) {
  const { loadGltf } = await import('./gltf_loader.js');
  return (await loadGltf(url)).scene;
}

export class ShotsLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/battle_state.js').BattleState} battle
   * @param {import('./critters.js').CrittersLayer} critters
   * @param {import('./structures.js').StructuresLayer} structures
   * @param {{load?: (url:string) => Promise<THREE.Object3D>}} [opts]  scene of projectiles.glb (tests)
   */
  constructor(world, battle, critters, structures, { load = loadParts } = {}) {
    this.world = world;
    this.battle = battle;
    this.critters = critters;
    this.structures = structures;
    /** @type {Map<string, THREE.InstancedMesh>} node name → all instances of it */
    this._batches = new Map();
    /** @type {Map<string, object>} shot key → its flight */
    this._live = new Map();
    /** @type {Set<object>} live flights and those still finishing */
    this._flights = new Set();
    /** @type {Array<{origin:THREE.Vector3, born:number, spec:object, color:THREE.Color}>} explosions */
    this._booms = [];
    this._boomMesh = this._createBoomMesh();
    this._nextId = 0;
    this.ready = load(PROJECTILES_URL)
      .then((root) => this._createBatches(root))
      .catch((err) => console.warn('[shots] projectiles not loaded', err));
  }

  /** Tile key of the tower that fired a shot (from battle_setup structures). */
  towerKey(shot) {
    return hexKey(shot.origin_q, shot.origin_r);
  }

  /**
   * Take over the shots of the battle state. Called right after a battle_update
   * as well: a shot that killed its target arrives in the same message as the
   * death, and the target's position must be read before the critter is removed.
   */
  sync(now = performance.now()) {
    for (const [key, data] of this.battle.shots) {
      let flight = this._live.get(key);
      if (flight && flight.data !== data) {
        if (sameShot(flight.motion, data)) feedFlight(flight.motion, data, now);
        else {
          endFlight(flight.motion);
          flight = null;
        }
      }
      if (!flight) {
        const look = projectileFor(data, this.battle.shotCatalog);
        if (!look.spec) continue; // no entry for this tower: nothing to draw
        flight = {
          id: this._nextId++, look, motion: newFlight(data, now, this.battle.playbackSpeed || 1),
          origin: new THREE.Vector3(), target: null,
        };
        this._live.set(key, flight);
        this._flights.add(flight);
      }
      flight.data = data;
      this._locate(flight);
    }
    for (const [key, flight] of this._live) {
      if (this.battle.shots.has(key)) continue;
      endFlight(flight.motion);
      this._live.delete(key);
    }
  }

  update(now = performance.now()) {
    this.sync(now);
    for (const mesh of this._batches.values()) mesh.count = 0;
    for (const flight of this._flights) {
      if (!advanceFlight(flight.motion, now, MIN_VISIBLE_MS[flight.look.spec.motion])) {
        this._flights.delete(flight);
        this._explode(flight, now);
        continue;
      }
      if (flight.target) this._draw(flight, now);
    }
    for (const mesh of this._batches.values()) {
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    }
    this._drawBooms(now);
  }

  clear() {
    this._live.clear();
    this._flights.clear();
    this._booms = [];
    for (const mesh of this._batches.values()) {
      mesh.count = 0;
      mesh.visible = false;
    }
    this._boomMesh.count = 0;
    this._boomMesh.visible = false;
  }

  /** Shots and explosions on screen or about to be (the ticker keeps running while > 0). */
  get count() {
    return this._flights.size + this._booms.length;
  }

  _locate(flight) {
    const { data } = flight;
    flight.origin.copy(this.structures.projectileOrigin(this.towerKey(data), data.projectile_y_offset));
    const target = this.critters.centerOf(data.target_cid);
    if (target) flight.target = (flight.target || new THREE.Vector3()).copy(target);
  }

  _draw(flight, now) {
    const { look, origin, target, motion } = flight;
    const spec = look.spec;
    if (this._live.get(`${flight.data.source_sid}_${flight.data.target_cid}`) === flight) this._locate(flight);
    const t = releasedProgress(motion, now);
    if (t === null) return;
    const age = (now - motion.born) / 1000;
    const distance = origin.distanceTo(target);

    if (spec.motion === 'beam') {
      facing(_dir.subVectors(target, origin), _quat);
      let width = 1;
      if (flight.look.kind === 'lightning') {
        // a new roll every few frames makes the jagged bolt flicker
        const step = Math.floor(now / FLICKER_MS) + flight.id;
        _quat.multiply(_spin.setFromAxisAngle(_axisZ, (step * 2.39996) % (Math.PI * 2)));
      } else {
        width = 1 + 0.2 * Math.sin(age * 40);
      }
      _matrix.compose(origin, _quat, _scale.set(width, width, distance));
      this._push(spec.parts, _matrix);
      return;
    }

    if (spec.motion === 'spray') {
      const reach = Math.min(1, age / SPRAY_REACH_S);
      const fade = 1 - 0.6 * Math.max(0, t - 0.7) / 0.3; // dies down as the shot arrives
      // two copies rolling against each other make the fire churn
      for (let i = 0; i < 2; i++) {
        facing(_dir.subVectors(target, origin), _quat);
        _quat.multiply(_spin.setFromAxisAngle(_axisZ, (i ? -13 : 9) * age + flight.id + i));
        const flicker = 1 + 0.08 * Math.sin(age * (i ? 37 : 29) + flight.id);
        const width = look.scale * (0.5 + 0.5 * reach) * flicker;
        _matrix.compose(origin, _quat, _scale.set(width, width, distance * reach * flicker * (i ? 0.8 : 1)));
        this._push(spec.parts, _matrix, _color.setScalar(fade));
      }
      return;
    }

    if (spec.motion === 'wave') {
      facing(_dir.subVectors(target, origin), _quat);
      // the last arcs still have to arrive after the first one did: stretch the run over the whole flight
      const run = t * (1 + WAVE_GAP * (WAVE_ARCS - 1));
      for (let i = 0; i < WAVE_ARCS; i++) {
        const u = run - i * WAVE_GAP;
        if (u <= 0.05 || u > 1) continue;
        _matrix.compose(origin, _quat, _scale.setScalar(distance * u));
        // additive: a darker instance colour is a more transparent arc
        this._push(spec.parts, _matrix, _color.setScalar((1 - 0.6 * u) * (1 - 0.25 * i)));
      }
      return;
    }

    const height = look.arc * distance;
    flightPoint(origin, target, t, height, _pos);
    facing(flightDirection(origin, target, t, height, _dir), _quat);
    if (spec.tumble) _quat.multiply(_spin.setFromAxisAngle(_axisX, age * spec.tumble + flight.id));
    if (spec.roll) _quat.multiply(_spin.setFromAxisAngle(_axisZ, age * spec.roll + flight.id));
    let size = look.scale;
    if (spec.grow) size *= 1 + (spec.grow - 1) * t;
    if (spec.pulse) size *= 1 + spec.pulse * Math.sin(age * 30 + flight.id);
    _matrix.compose(_pos, _quat, _scale.setScalar(size));
    this._push(spec.parts, _matrix);
  }

  /** A splash shot that reached its target bursts there, if its kind has an explosion. */
  _explode(flight, now) {
    const boom = flight.look.spec.explosion;
    if (!boom || !flight.target || flight.data.shot_type !== SPLASH_SHOT) return;
    this._booms.push({ origin: flight.target.clone(), born: now, spec: boom, color: new THREE.Color(boom.color) });
  }

  _drawBooms(now) {
    this._booms = this._booms.filter((b) => now - b.born < b.spec.duration_ms);
    const mesh = this._boomMesh;
    let n = 0;
    for (const b of this._booms) {
      if (n >= mesh.instanceMatrix.count) break;
      const age = (now - b.born) / b.spec.duration_ms; // 0 → 1
      const grown = 1 - (1 - age) ** 3; // fast start, slow end
      _scale.setScalar(b.spec.scale * (BOOM_START + (1 - BOOM_START) * grown));
      _matrix.compose(b.origin, _quat.identity(), _scale);
      mesh.setMatrixAt(n, _matrix);
      // additive: fading = darkening the tint
      mesh.setColorAt(n, _color.copy(b.color).multiplyScalar(1 - age));
      n += 1;
    }
    mesh.count = n;
    mesh.visible = n > 0;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  }

  _push(parts, matrix, color = _WHITE) {
    for (const name of parts) {
      let mesh = this._batches.get(name);
      if (!mesh) continue; // still loading
      if (mesh.count >= mesh.instanceMatrix.count) mesh = this._grow(name, mesh);
      mesh.setMatrixAt(mesh.count, matrix);
      mesh.setColorAt(mesh.count, color);
      mesh.count += 1;
    }
  }

  _createBatches(root) {
    root.updateMatrixWorld(true);
    root.traverse((node) => {
      if (!node.isMesh) return;
      // the node transform of the compressed file belongs into the vertices: instances replace it
      const geometry = node.geometry.clone().applyMatrix4(node.matrixWorld);
      const material = materialFor(node.material.name);
      this._batches.set(node.name, this._createMesh(node.name, geometry, material, MIN_CAPACITY));
    });
  }

  _createMesh(name, geometry, material, capacity) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = `shot:${name}`;
    // per-instance colours must exist before the first render, or the shader is built without them
    mesh.setColorAt(0, _WHITE);
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false; // instances spread over the whole map
    this.world.scene.add(mesh);
    return mesh;
  }

  _createBoomMesh() {
    const material = new THREE.MeshBasicMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), material, BOOM_CAPACITY);
    mesh.name = 'shot:explosion';
    mesh.setColorAt(0, _WHITE);
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    this.world.scene.add(mesh);
    return mesh;
  }

  _grow(name, mesh) {
    const bigger = this._createMesh(name, mesh.geometry, mesh.material, mesh.instanceMatrix.count * 2);
    bigger.instanceMatrix.array.set(mesh.instanceMatrix.array);
    bigger.instanceColor.array.set(mesh.instanceColor.array);
    bigger.count = mesh.count;
    this.world.scene.remove(mesh);
    mesh.dispose(); // instance buffers only; geometry and material move on
    this._batches.set(name, bigger);
    return bigger;
  }
}
