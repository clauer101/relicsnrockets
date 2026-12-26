/**
 * The 3D world: renderer, fixed camera, pan/zoom controls and the render loop.
 *
 * Camera: fixed heading (north up) and fixed 55° pitch — only pan and zoom.
 * Rendering is on demand: a frame is drawn when something requested it, while
 * controls are damping, or while any animation source is registered.
 *
 * Shadows: the sun is fixed to the map, so the shadow map is only redrawn after
 * requestRender() (content changed), not for camera moves or running animations.
 */

import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { initGltfLoader } from './gltf_loader.js';

const PITCH_DEG = 55;
const FOV_DEG = 40;
const MIN_DISTANCE = 4;
const MAX_DISTANCE = 45;
const START_DISTANCE = 18;
const SHADOW_MARGIN = 4;

/** Seconds between frames while only ambient clips move (20 fps). */
const AMBIENT_FRAME_S = 1 / 20;
/** Display refresh jitters: a frame this much early still counts, or 60 Hz would drop to 15 fps. */
const FRAME_SLACK_S = 0.004;

export class WorldScene {
  /**
   * @param {HTMLElement} container
   * @param {{shadows?:boolean, antialias?:boolean, maxPixelRatio?:number}} [quality]  see world/quality.js
   */
  constructor(container, { shadows = true, antialias = true, maxPixelRatio = 2 } = {}) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxPixelRatio));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    initGltfLoader(this.renderer);
    container.appendChild(this.renderer.domElement);

    // DOM labels anchored in 3D (coordinate labels, later HUD text)
    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.domElement.className = 'world-labels';
    container.appendChild(this.labelRenderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1b2430);
    this.scene.fog = new THREE.Fog(0x1b2430, 40, 90);

    this.camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.1, 300);
    this.controls = this._createControls();
    this._setupLights();
    this._setupGround();

    /** True once the user panned/zoomed — stops automatic re-fitting. */
    this.userInteracted = false;
    /** @type {THREE.Box3|null} map bounds the camera target is clamped to */
    this._bounds = null;
    this._fit = null;
    this._dirty = true;
    this._shadowsDirty = true;
    this._frames = 0;
    this._fps = 0;
    this._fpsT0 = performance.now();
    /** @type {Set<(dt:number) => void>} per-frame callbacks */
    this._tickers = new Set();
    /** @type {Set<(dt:number) => void>} the tickers that only move ambient clips (subset of _tickers) */
    this._ambientTickers = new Set();
    /** Seconds since the tickers last ran. */
    this._pendingDt = 0;
    /** @type {Set<() => void>} called right before each rendered frame (after the tickers) */
    this._preRender = new Set();
    this._clock = new THREE.Clock();
    /** @type {((dt:number) => void)|null} drives the camera instead of the map controls (ruler mode) */
    this._cameraDriver = null;

    this._resizeObserver = new ResizeObserver(() => this._resize());
    this._resizeObserver.observe(container);
    this._resize();
    this.lookAt(new THREE.Vector3(0, 0, 0), START_DISTANCE);
    this.renderer.setAnimationLoop(() => this._frame());
  }

  _createControls() {
    const controls = new MapControls(this.camera, this.renderer.domElement);
    controls.enableRotate = false;
    controls.screenSpacePanning = false;
    controls.zoomToCursor = true;
    controls.enableDamping = true;
    // Touch: tight damping so the map sticks to the finger; mouse keeps the soft glide
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    controls.dampingFactor = coarse ? 0.4 : 0.12;
    controls.minDistance = MIN_DISTANCE;
    controls.maxDistance = MAX_DISTANCE;
    controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    controls.addEventListener('start', () => { this.userInteracted = true; });
    controls.addEventListener('change', () => {
      this._clampTarget();
      this._redraw();
    });
    return controls;
  }

  _setupLights() {
    this.scene.add(new THREE.HemisphereLight(0xdfefff, 0x3a3020, 1.2));
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    sun.position.set(12, 22, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 80 });
    sun.shadow.bias = -0.0005;
    this.scene.add(sun, sun.target);
    this.sun = sun;
  }

  _setupGround() {
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(120, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x24301f, roughness: 1 }),
    );
    ground.position.y = -0.01;
    ground.receiveShadow = true;
    this.scene.add(ground);
    this.ground = ground;
  }

  /**
   * Frame the map: clamp panning to its bounds, move ground and sun (shadow
   * camera) to it, and — until the user interacted — fit the camera to `fit`.
   * @param {THREE.Box3} bounds  world-space bounds of everything drawn (pan limit, shadows)
   * @param {{force?:boolean, fit?:THREE.Box3}} [opts]
   *   fit: the part the camera frames (default `bounds`); the own map, so that
   *   neighbor data arriving later does not move the camera
   */
  setMapBounds(bounds, { force = false, fit = bounds } = {}) {
    this._bounds = bounds.clone();
    this._fit = fit.clone();
    const sphere = (box) => ({
      center: box.getCenter(new THREE.Vector3()).setY(0),
      radius: Math.max(box.getSize(new THREE.Vector3()).length() / 2, 2),
    });
    const { center, radius } = sphere(bounds);

    this.ground.position.set(center.x, -0.01, center.z);
    this.sun.target.position.copy(center);
    this.sun.position.copy(center).add(new THREE.Vector3(12, 22, 8));
    const s = radius + SHADOW_MARGIN;
    Object.assign(this.sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s });
    this.sun.shadow.camera.updateProjectionMatrix();

    if (force || !this.userInteracted) {
      // Distance at which a sphere of the fit radius fits the narrower field of view
      const view = sphere(fit);
      const vFov = THREE.MathUtils.degToRad(FOV_DEG);
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * this.camera.aspect);
      const distance = view.radius / Math.sin(Math.min(vFov, hFov) / 2);
      this.lookAt(view.center, THREE.MathUtils.clamp(distance, MIN_DISTANCE, MAX_DISTANCE));
    }
    this.requestRender();
  }

  /** Keep the camera target inside the map bounds (camera moves along). */
  _clampTarget() {
    if (!this._bounds) return;
    const t = this.controls.target;
    const x = THREE.MathUtils.clamp(t.x, this._bounds.min.x, this._bounds.max.x);
    const z = THREE.MathUtils.clamp(t.z, this._bounds.min.z, this._bounds.max.z);
    if (x === t.x && z === t.z) return;
    this.camera.position.x += x - t.x;
    this.camera.position.z += z - t.z;
    t.x = x;
    t.z = z;
  }

  /** Move camera and target together on the ground plane (edge panning while dragging). */
  panBy(dx, dz) {
    this.controls.target.x += dx;
    this.controls.target.z += dz;
    this.camera.position.x += dx;
    this.camera.position.z += dz;
    this._clampTarget();
    this._redraw();
  }

  /** Point the fixed-angle camera at a world position from a given distance. */
  lookAt(target, distance = this.camera.position.distanceTo(this.controls.target)) {
    const pitch = THREE.MathUtils.degToRad(PITCH_DEG);
    this.controls.target.copy(target);
    this.camera.position.set(target.x, target.y + distance * Math.sin(pitch), target.z + distance * Math.cos(pitch));
    this.camera.lookAt(target);
    this.controls.update();
    this._redraw();
  }

  /** The scene content changed: draw a frame, including the shadows. */
  requestRender() {
    this._shadowsDirty = true;
    this._redraw();
  }

  /** Draw a frame; only the view changed. */
  _redraw() {
    this._dirty = true;
  }

  /**
   * After a restored WebGL context: a frame drawn while the context was lost can
   * throw inside three.js, which ends its animation loop.
   */
  restartLoop() {
    this.renderer.setAnimationLoop(null);
    this.renderer.setAnimationLoop(() => this._frame());
    this.requestRender();
  }

  /**
   * Hand the camera to a per-frame driver (ruler mode): pan/zoom are off, the
   * driver places the camera each frame and keeps `controls.target` on its
   * look-at point (LOD reads it). null hands the camera back to the controls.
   * @param {((dt:number) => void)|null} fn
   */
  setCameraDriver(fn) {
    this._cameraDriver = fn;
    this.controls.enabled = !fn;
    this._redraw();
  }

  /** Camera position and target (to return to later with restoreView). */
  saveView() {
    return { position: this.camera.position.clone(), target: this.controls.target.clone() };
  }

  /** @param {{position:THREE.Vector3, target:THREE.Vector3}} view */
  restoreView(view) {
    this.camera.position.copy(view.position);
    this.controls.target.copy(view.target);
    this.camera.lookAt(view.target);
    this.controls.update();
    this._redraw();
  }

  /** Register a callback that runs right before each rendered frame (does not keep the loop running). */
  addPreRender(fn) {
    this._preRender.add(fn);
    return () => this._preRender.delete(fn);
  }

  /**
   * Register a per-frame callback; keeps the loop rendering while registered.
   * @param {(dt:number) => void} fn
   * @param {{ambient?:boolean}} [opts]  ambient: flags, fire, smoke — 20 fps are enough while nothing else moves
   */
  addTicker(fn, { ambient = false } = {}) {
    this._tickers.add(fn);
    if (ambient) this._ambientTickers.add(fn);
    return () => {
      this._tickers.delete(fn);
      this._ambientTickers.delete(fn);
    };
  }

  _resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // Until the user takes over, keep the whole map in view (e.g. on rotation)
    if (this._bounds && !this.userInteracted) this.setMapBounds(this._bounds, { fit: this._fit });
    this._redraw();
  }

  _frame() {
    this._pendingDt += this._clock.getDelta();
    // controls.update() returns true while damping still moves the camera
    const moving = this._cameraDriver ? true : this.controls.update();
    const ambientOnly = !this._dirty && !moving && this._tickers.size > 0 && this._tickers.size === this._ambientTickers.size;
    if (ambientOnly && this._pendingDt < AMBIENT_FRAME_S - FRAME_SLACK_S) return;
    const dt = Math.min(this._pendingDt, 0.1);
    this._pendingDt = 0;
    for (const fn of this._tickers) fn(dt);
    // After the tickers: the critters have moved this frame
    this._cameraDriver?.(dt);
    // Rendered frames per wall-clock second (0 while idle — rendering is on demand)
    const now = performance.now();
    if (now - this._fpsT0 >= 1000) {
      this._fps = (this._frames * 1000) / (now - this._fpsT0);
      this._frames = 0;
      this._fpsT0 = now;
    }
    if (!(this._dirty || moving || this._tickers.size)) return;
    this._dirty = false;
    for (const fn of this._preRender) fn();
    if (this._shadowsDirty) {
      this._shadowsDirty = false;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
    this._frames++;
  }

  /** Render statistics for the dev overlay. */
  stats() {
    const { render, memory } = this.renderer.info;
    return {
      fps: this._fps,
      calls: render.calls,
      triangles: render.triangles,
      geometries: memory.geometries,
      textures: memory.textures,
      pixelRatio: this.renderer.getPixelRatio(),
      shadows: this.renderer.shadowMap.enabled,
      // Camera distance to the look-at point (smaller = closer), with the limits of the controls
      zoom: {
        distance: this.camera.position.distanceTo(this.controls.target),
        min: this.controls.minDistance,
        max: this.controls.maxDistance,
      },
      parts: this._drawParts(),
    };
  }

  /** Visible drawables by kind (where the draw calls come from; casters count twice in frames that redraw the shadows). */
  _drawParts() {
    const parts = { instanced: 0, skinned: 0, morph: 0, mesh: 0, sprite: 0, other: 0 };
    this.scene.traverseVisible((o) => {
      if (o.isInstancedMesh) parts.instanced += o.count > 0 ? 1 : 0;
      else if (o.isSkinnedMesh) parts.skinned++;
      else if (o.isMesh) parts[o.geometry.morphAttributes?.position ? 'morph' : 'mesh']++;
      else if (o.isSprite) parts.sprite++;
      else if (o.isLine || o.isPoints) parts.other++;
    });
    return parts;
  }

  dispose() {
    this.renderer.setAnimationLoop(null);
    this._resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelRenderer.domElement.remove();
  }
}
