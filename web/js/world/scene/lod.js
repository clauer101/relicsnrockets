/**
 * Level of detail of placed models: every copy is drawn either `near` (the assets/3d_high model,
 * detailed, animated by clips) or `far` (assets/3d_far: vertex colours, no textures, one instanced mesh per model type;
 * a critter's walk cycle is a set of poses blended through per-instance morph weights).
 *
 * The level follows the size a copy has on screen (drawing-buffer pixels, with hysteresis) and whether it is in the
 * view at all: seen from the flight level everything is far, zooming in turns the copies close to the camera near.
 * `?lod=near|far|auto` selects the mode.
 *
 * Automatic switching is DISABLED for now (DEFAULT_LOD_MODE = 'near'): everything stays on the assets/3d_high
 * models at every zoom, and the far models are not even loaded (world_app.js). The switch itself (LodView, nextLevel,
 * assets/3d_far, thresholds) is kept; set DEFAULT_LOD_MODE to 'auto' to re-enable it, or use `?lod=auto` to try it.
 */

import * as THREE from 'three';

export const LOD_MODES = ['auto', 'near', 'far'];

/** Pixel heights (drawing buffer): near from `near` up, back to far below `far`. Overridable per quality profile. */
export const DEFAULT_THRESHOLDS = {
  tower: { near: 110, far: 90 },
  critter: { near: 70, far: 55 },
};

/**
 * Flags, fire and smoke (morph-target meshes, one draw call each) are only drawn when zoomed in: on at `on` px,
 * off again below `off` px, measured like the tower level (a TOWER_REFERENCE_SIZE unit at the look-at distance).
 */
export const DEFAULT_EFFECTS = { on: 160, off: 130 };

/**
 * Towers switch by zoom, not by their own size: with a `target` the level follows the screen height of a unit this
 * tall at the camera's distance to its look-at point, so all towers (0.9 .. 2.4 units tall) switch at the same zoom.
 */
export const TOWER_REFERENCE_SIZE = 1.5;

/** Mode without a `?lod=` parameter. 'near' = LOD switching off (always high); 'auto' = switch by zoom. */
export const DEFAULT_LOD_MODE = 'near';

/** @returns {'auto'|'near'|'far'} */
export function lodMode(search = window.location.search) {
  const mode = new URLSearchParams(search).get('lod');
  return LOD_MODES.includes(mode) ? mode : DEFAULT_LOD_MODE;
}

/** Height in drawing-buffer pixels of something `size` world units tall at `distance` from a perspective camera. */
export function projectedPixels(size, distance, bufferHeight, fovDeg) {
  return (size * bufferHeight) / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2) * Math.max(distance, 1e-6));
}

/** Hysteresis: a far copy turns near at `enter` px, a near copy turns far only below `leave` px. */
export function nextLevel(isNear, px, enter, leave) {
  return isNear ? px >= leave : px >= enter;
}

/**
 * Morph weights that show pose `phase` (0..1 of the loop) of a far critter with `poses` poses: pose 0 is the base
 * mesh, pose k is morph target k-1 (relative), two neighbouring poses are blended.
 * @param {number} phase
 * @param {number} poses  number of poses (morph targets + 1)
 * @param {Float32Array|number[]} out  length poses - 1, overwritten
 */
export function poseWeights(phase, poses, out) {
  out.fill(0);
  if (poses < 2) return out;
  const x = (((phase % 1) + 1) % 1) * poses;
  const i0 = Math.floor(x) % poses;
  const f = x - Math.floor(x);
  const i1 = (i0 + 1) % poses;
  if (i0 > 0) out[i0 - 1] = 1 - f;
  if (i1 > 0) out[i1 - 1] = f;
  return out;
}

/** The camera as seen by the level decision; `prepare()` once per rendered frame, before the layers ask. */
export class LodView {
  /**
   * @param {THREE.PerspectiveCamera} camera
   * @param {THREE.WebGLRenderer} renderer
   * @param {{mode?:string, tower?:{near:number, far:number}, critter?:{near:number, far:number},
   *          target?:() => THREE.Vector3}} [opts]  target: the camera's look-at point (towers switch by zoom, see TOWER_REFERENCE_SIZE)
   */
  constructor(camera, renderer, { mode = 'auto', tower, critter, effects, target = null } = {}) {
    this.camera = camera;
    this.renderer = renderer;
    this.mode = mode;
    this.target = target;
    this.thresholds = { tower: tower || DEFAULT_THRESHOLDS.tower, critter: critter || DEFAULT_THRESHOLDS.critter };
    this.effects = effects || DEFAULT_EFFECTS;
    this.frustum = new THREE.Frustum();
    this.bufferHeight = 1;
    /** True when camera or viewport differ from the previous prepare() (layers re-decide only then). */
    this.changed = true;
    this._last = new Float64Array(18);
    this._m = new THREE.Matrix4();
    this._sphere = new THREE.Sphere();
  }

  prepare() {
    const cam = this.camera;
    cam.updateMatrixWorld(); // the renderer refreshes it later; the callbacks run before
    const height = this.renderer.domElement.height || 1;
    const e = cam.matrixWorld.elements;
    let changed = height !== this._last[16] || cam.fov !== this._last[17];
    for (let i = 0; i < 16; i++) {
      if (e[i] !== this._last[i]) {
        changed = true;
        this._last[i] = e[i];
      }
    }
    this._last[16] = height;
    this._last[17] = cam.fov;
    this.bufferHeight = height;
    this.changed = changed;
    if (changed) {
      this._m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this._m);
    }
  }

  /** Height in drawing-buffer pixels of something `size` units tall at `center`. */
  pixels(size, center) {
    return projectedPixels(size, this.camera.position.distanceTo(center), this.bufferHeight, this.camera.fov);
  }

  /**
   * Should a copy be drawn near? Far while it is outside the view or small on screen.
   * @param {boolean} wasNear  its current level (hysteresis)
   * @param {'tower'|'critter'} kind
   * @param {number} size  its largest world extent
   * @param {THREE.Vector3} center  world position of its middle
   */
  wantsNear(wasNear, kind, size, center) {
    if (this.mode === 'near') return true;
    if (this.mode === 'far') return false;
    if (!this.frustum.intersectsSphere(this._sphere.set(center, size * 0.6))) return false;
    const t = this.thresholds[kind];
    const zoomLevel = kind === 'tower' && this.target;
    const px = zoomLevel
      ? projectedPixels(TOWER_REFERENCE_SIZE, this.camera.position.distanceTo(this.target()), this.bufferHeight, this.camera.fov)
      : this.pixels(size, center);
    return nextLevel(wasNear, px, t.near, t.far);
  }

  /**
   * Should the ambient effects (flags, fire, smoke) of a tower be drawn? Follows the zoom, never the mode.
   * @param {boolean} wasOn  current state (hysteresis)
   */
  wantsEffects(wasOn) {
    if (!this.target) return true;
    const px = projectedPixels(TOWER_REFERENCE_SIZE, this.camera.position.distanceTo(this.target()), this.bufferHeight, this.camera.fov);
    return nextLevel(wasOn, px, this.effects.on, this.effects.off);
  }
}
