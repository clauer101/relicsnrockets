/**
 * Zoom view of the 3D world: the camera state each frame, and the zoom-dependent drawing of the ambient effects.
 *
 * Flags, fire and smoke (morph-target meshes, one draw call each) are only drawn when zoomed in: on at `on` px,
 * off again below `off` px. The zoom is measured as the screen height of a TOWER_REFERENCE_SIZE unit at the
 * camera's distance to its look-at point, so all towers switch at the same zoom.
 */

import * as THREE from 'three';

/** Flags, fire and smoke are on at `on` px and off below `off` px (drawing-buffer pixels). */
export const DEFAULT_EFFECTS = { on: 160, off: 130 };

/**
 * The zoom is measured as the screen height of a unit this tall at the camera's distance to its look-at point, so
 * all towers (0.9 .. 2.4 units tall) switch at the same zoom.
 */
export const TOWER_REFERENCE_SIZE = 1.5;

/** Height in drawing-buffer pixels of something `size` world units tall at `distance` from a perspective camera. */
export function projectedPixels(size, distance, bufferHeight, fovDeg) {
  return (size * bufferHeight) / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2) * Math.max(distance, 1e-6));
}

/** Hysteresis: off turns on at `enter` px, on turns off only below `leave` px. */
export function nextLevel(isOn, px, enter, leave) {
  return isOn ? px >= leave : px >= enter;
}

/** The camera as seen by the zoom decision; `prepare()` once per rendered frame, before the layers ask. */
export class LodView {
  /**
   * @param {THREE.PerspectiveCamera} camera
   * @param {THREE.WebGLRenderer} renderer
   * @param {{effects?:{on:number, off:number}, target?:() => THREE.Vector3}} [opts]
   *   target: the camera's look-at point (the zoom is measured there, see TOWER_REFERENCE_SIZE)
   */
  constructor(camera, renderer, { effects, target = null } = {}) {
    this.camera = camera;
    this.renderer = renderer;
    this.target = target;
    this.effects = effects || DEFAULT_EFFECTS;
    this.bufferHeight = 1;
    /** True when camera or viewport differ from the previous prepare() (layers re-decide only then). */
    this.changed = true;
    this._last = new Float64Array(18);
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
  }

  /**
   * Should the ambient effects (flags, fire, smoke) of a tower be drawn? Follows the zoom.
   * @param {boolean} wasOn  current state (hysteresis)
   */
  wantsEffects(wasOn) {
    if (!this.target) return true;
    const px = projectedPixels(TOWER_REFERENCE_SIZE, this.camera.position.distanceTo(this.target()), this.bufferHeight, this.camera.fov);
    return nextLevel(wasOn, px, this.effects.on, this.effects.off);
  }
}
