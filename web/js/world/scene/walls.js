/**
 * Walls (buildings with `placement: border`) on the outline of the own empire.
 *
 * One wall level stands at a time (rules/wall_rules.js currentWall); every edge of the
 * outline gets one piece (rules/wall_rules.js wallPieces). A piece is a hex-ring section with
 * mitered ends: the model (`x.glb`) closes with its neighbors at convex corners, `x_flip.glb`
 * at concave ones. Pieces are not fitted to a box: they keep the model's size, scaled so the
 * model's hex (edge line at EDGE_Z) is the tile's hex. Wherever a piece's ends are not both convex
 * the (wider) flip model is clipped along the exact miter planes of its two corners, so neighbors
 * meet flush whatever the corner combination. A box stands in until the GLB is loaded
 * (or when the wall has none). While a wall is being placed, the preview replaces the drawn wall.
 *
 * Pieces of one kind are identical and only placed differently, so they are drawn instanced: one
 * InstancedMesh per mesh of the model and per variant (normal; flip clipped for each corner
 * combination), i.e. a handful of draw calls however long the outline is. The model's scale is baked
 * into the instance geometry, so a variant's clip planes are the same for all its instances and run
 * in the shader in the piece's local frame (clipping planes of the material are world-space).
 */

import { drape, groundHeight } from './ground.js';
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { state as store } from '../../state.js';
import { eventBus } from '../../events.js';
import { isGameFrozen } from '../../lib/game_state.js';
import { QUEUES, queueProgress, effortPct } from '../../lib/queue_progress.js';
import { fmtSecs } from '../../lib/format.js';
import { icon } from '../ui/icons.js';
import { applyLabelScale } from './label_scale.js';
import { currentWall, wallPiecesFor } from '../rules/wall_rules.js';
import { hexToWorld } from './terrain.js';
import { TILE_TOP } from './model_rules.js';

/** Distance from the hex center to the model's wall line (wall models are authored around z = 0.832, outside = +z). */
const EDGE_Z = 0.832;
/** Distance from a tile center to its edge in world units (hex radius 1). */
const APOTHEM = Math.sqrt(3) / 2;
const MODEL_SCALE = APOTHEM / EDGE_Z;
/** Miter: a wall at depth d (outward from the edge line) ends d·tan(30°) beyond (convex) or short of (concave) the corner. */
const MITER = Math.tan(Math.PI / 6);
const MITER_SIGN = { convex: 1, concave: -1, straight: 0 };
/** Unused by the placement (the transform below is fixed), but models.get wants a fit box. */
const FIT = { width: 1, depth: 1 };
const PLACEMENT = { scale: MODEL_SCALE, offset: [0, 0, 0], yaw: 0, hover: 0 };
const SEGMENT_HEIGHT = 0.35;
const CONSTRUCTION_OPACITY = 0.45;
const PREVIEW_OPACITY = 0.8;
/** The bar sits right on top of its wall piece (pieces are SEGMENT_HEIGHT high). */
const LABEL_HEIGHT = SEGMENT_HEIGHT + 0.12;

export class WallLayer {
  /**
   * @param {import('./world_scene.js').WorldScene} world
   * @param {import('../state/map_state.js').MapState} state
   * @param {import('./models.js').ModelCache} models
   */
  constructor(world, state, models) {
    this.world = world;
    this.state = state;
    this.models = models;
    this._group = new THREE.Group();
    world.scene.add(this._group);
    this._preview = null;
    this._signature = '';
    this._pieceCount = 0;
    /** @type {THREE.InstancedMesh[]} */
    this._meshes = [];
    this._geometries = [];
    this._materials = [];
    this._boxGeometry = new THREE.BoxGeometry(1, SEGMENT_HEIGHT, 0.45);
    this._buildIid = null;
    /** @type {{remainSecs:number, fullEffort:number, multiplier:number, at:number}|null} countdown while the queue builds the wall */
    this._active = null;
    this._label = this._createLabel();
    state.on('tiles', () => this.sync());
    eventBus.on('state:summary', () => this.sync());
    eventBus.on('state:items', () => this.sync());
    this._timer = setInterval(() => this._tick(), 1000);
    this._onZoom = () => applyLabelScale(this._label.element, this.world);
    world.controls.addEventListener('change', this._onZoom);
    this.sync();
  }

  /** Progress bar like the one of a building under construction (pause symbol while the queue works elsewhere). */
  _createLabel() {
    const el = document.createElement('div');
    el.className = 'building-label';
    el.style.display = 'none';
    el.innerHTML = '<div class="building-label__box">'
      + '<span class="building-label__text"></span>'
      + '<div class="building-label__row">'
      + `<span class="building-label__pause">${icon('pause', { size: 14 })}</span>`
      + '<span class="bar bar--buildings"><span class="bar__fill"></span></span></div></div>';
    const label = new CSS2DObject(el);
    label.visible = false;
    this.world.scene.add(label);
    this._pause = el.querySelector('.building-label__pause');
    this._text = el.querySelector('.building-label__text');
    this._fill = el.querySelector('.bar__fill');
    return label;
  }

  /** Show the bar while `iid` is under construction (null: hide), on the front-most wall piece. */
  _updateLabel(iid, pieces) {
    this._buildIid = iid;
    const visible = !!iid && pieces.length > 0;
    this._label.visible = visible;
    this._label.element.style.display = visible ? '' : 'none';
    if (!visible) {
      this._active = null;
      return;
    }
    // On the wall piece at the front of the map (lowest on screen; the first one on ties), above the wall itself
    const front = pieces.reduce((best, p) => (this._edgeZ(p) > this._edgeZ(best) + 1e-6 ? p : best));
    const at = new THREE.Vector3().setFromMatrixPosition(this._matrix(front, APOTHEM));
    this._label.position.set(at.x, TILE_TOP + groundHeight(at.x, at.z) + LABEL_HEIGHT, at.z);
    applyLabelScale(this._label.element, this.world);
    this._updateActive();
  }

  /** World z of a piece's wall line. */
  _edgeZ({ z, yaw }) {
    return z + Math.cos(yaw) * APOTHEM;
  }

  _updateActive() {
    const iid = this._buildIid;
    if (!iid) return;
    const { summary, items } = store;
    const q = QUEUES.buildings;
    const prog = queueProgress(summary, items?.buildings?.[iid], iid, q.storedKey, q.speedFn);
    if (summary?.[q.queueKey] === iid) {
      this._active = { remainSecs: prog.remainSecs, fullEffort: prog.fullEffort, multiplier: prog.multiplier > 0 ? prog.multiplier : 1, at: performance.now() };
      this._tick();
    } else {
      this._active = null;
      this._pause.hidden = false;
      this._text.textContent = 'paused';
      this._fill.style.width = `${prog.pct}%`;
      this.world.requestRender();
    }
  }

  _tick() {
    const active = this._active;
    if (!active || !this._buildIid) return;
    const elapsed = isGameFrozen() ? 0 : (performance.now() - active.at) / 1000;
    const remain = Math.max(0, active.remainSecs - elapsed);
    const width = `${effortPct(active.fullEffort, remain * active.multiplier).toFixed(1)}%`;
    this._pause.hidden = true;
    this._text.textContent = fmtSecs(Math.ceil(remain));
    if (this._fill.style.width !== width) {
      this._fill.style.width = width;
      this.world.requestRender();
    }
  }

  /** Show `iid` on the outline as a preview (null: back to the built wall). */
  setPreview(iid) {
    this._preview = iid;
    this.sync();
  }

  /**
   * Iid of the wall piece under a canvas position, or null.
   * @param {import('./picking.js').Picker} picker
   */
  pickAt(picker, x, y) {
    if (this._preview || !this._iid) return null;
    const { clientWidth: w, clientHeight: h } = this.world.renderer.domElement;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2((x / w) * 2 - 1, -(y / h) * 2 + 1), this.world.camera);
    const meshes = this._group.children.filter((m) => m.visible);
    return raycaster.intersectObjects(meshes, false).length ? this._iid : null;
  }

  /** Iid on the outline, its piece count and the number of instanced meshes drawn (read by tests). */
  get shown() {
    return { iid: this._iid ?? null, segments: this._pieceCount, drawCalls: this._group.children.filter((m) => m.visible).length };
  }

  sync() {
    const catalog = store.items?.catalog || {};
    const built = currentWall(store.summary, catalog);
    const wall = this._preview
      ? { iid: this._preview, opacity: PREVIEW_OPACITY }
      : built && { iid: built.iid, opacity: built.underConstruction ? CONSTRUCTION_OPACITY : 1 };
    const pieces = wall ? wallPiecesFor(this.state.tiles) : [];
    const signature = wall
      ? `${wall.iid}|${wall.opacity}|${pieces.map((p) => `${p.key}:${p.corner}:${p.minus}:${p.plus}`).join(';')}`
      : '';
    this._updateLabel(!this._preview && built?.underConstruction ? built.iid : null, pieces);
    if (signature === this._signature) return;
    this._signature = signature;
    this._clear();
    this._iid = wall?.iid;
    this._pieceCount = pieces.length;
    if (!wall) {
      this.world.requestRender();
      return;
    }
    const opacity = wall.opacity;
    const placeholder = this._instances(this._boxGeometry, this._material(0x9a8f7c, opacity), pieces.map((p) => this._matrix(p, APOTHEM)));
    placeholder.castShadow = opacity >= 1;
    this.world.requestRender();
    const model = catalog[wall.iid]?.model;
    if (model) this._showModel(model, pieces, opacity, signature, placeholder);
  }

  /** Piece transform: the origin is the owning tile's center, +z points out of the empire. `lift` moves it along z. */
  _matrix({ x, z, yaw }, lift = 0) {
    const origin = hexToWorld(0, 0, TILE_TOP);
    const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const offset = new THREE.Vector3(Math.sin(yaw) * lift, 0, Math.cos(yaw) * lift);
    const position = new THREE.Vector3(origin.x + x, origin.y, origin.z + z).add(offset);
    return new THREE.Matrix4().compose(position, rotation, new THREE.Vector3(1, 1, 1));
  }

  _instances(geometry, material, matrices) {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // the instances span the whole empire; the geometry's own bounds do not
    this._group.add(mesh);
    this._meshes.push(mesh);
    drape(mesh);
    return mesh;
  }

  async _showModel(model, pieces, opacity, signature, placeholder) {
    const flipModel = model.replace(/\.glb$/, '_flip.glb');
    let normal;
    let flip;
    try {
      [normal, flip] = await Promise.all([
        this.models.get(model, 'building', 1, FIT),
        // A missing flip model is not an error: the normal one is used for every piece
        pieces.some((p) => p.clip) ? this.models.get(flipModel, 'building', 1, FIT).catch(() => null) : null,
      ]);
    } catch (err) {
      console.warn(`[walls] ${model} failed to load, keeping placeholder:`, err.message);
      return;
    }
    if (signature !== this._signature) return; // another wall was shown while loading
    // Pieces of the same variant share their meshes: normal, or the flip model clipped at its two corners
    const variants = new Map();
    for (const piece of pieces) {
      const clipped = piece.clip && flip; // without a flip model the normal one is used as it is
      const key = clipped ? `${piece.minus}/${piece.plus}` : 'normal';
      if (!variants.has(key)) variants.set(key, { entry: clipped ? flip : normal, planes: clipped ? this._clipPlanes(piece) : null, matrices: [] });
      variants.get(key).matrices.push(this._matrix(piece));
    }
    for (const { entry, planes, matrices } of variants.values()) this._addVariant(entry, planes, matrices, opacity);
    placeholder.visible = false;
    this.world.requestRender();
  }

  /** One InstancedMesh per mesh of the model, in the piece's frame (the model's scale baked in). */
  _addVariant(entry, planes, matrices, opacity) {
    const { object } = this.models.instantiate(entry, PLACEMENT);
    object.updateMatrixWorld(true);
    object.traverse((o) => {
      if (!o.isMesh) return;
      const geometry = o.geometry.clone().applyMatrix4(o.matrixWorld);
      // Instances have no morph influences; a model that carries morph targets would crash the render
      geometry.morphAttributes = {};
      this._geometries.push(geometry);
      const material = this._own(o.material, opacity, planes);
      const mesh = this._instances(geometry, material, matrices);
      mesh.castShadow = opacity >= 1;
    });
  }

  /**
   * Planes (vec4: normal, constant; kept side: positive distance) that cut a piece at the miter of its two corners,
   * in the piece's local frame: x along the wall, z outward, the wall line at z = APOTHEM, corners at x = ±½.
   */
  _clipPlanes({ minus, plus }) {
    const plane = (sign, corner) => {
      const normal = new THREE.Vector3(-sign, 0, MITER_SIGN[corner] * MITER).normalize();
      return new THREE.Vector4(normal.x, normal.y, normal.z, -normal.dot(new THREE.Vector3(sign * 0.5, 0, APOTHEM)));
    };
    return [plane(1, plus), plane(-1, minus)];
  }

  /** Private, optionally translucent copy of a model material (the cached model stays untouched). */
  _own(source, opacity, planes = null) {
    const m = (Array.isArray(source) ? source[0] : source).clone();
    if (planes) {
      m.side = THREE.DoubleSide; // the cut opens the solid: show its inside
      m.onBeforeCompile = (shader) => {
        shader.uniforms.uWallPlaneA = { value: planes[0] };
        shader.uniforms.uWallPlaneB = { value: planes[1] };
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vWallLocal;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWallLocal = transformed;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vWallLocal;\nuniform vec4 uWallPlaneA;\nuniform vec4 uWallPlaneB;')
          .replace('void main() {', `void main() {
  if (dot(uWallPlaneA.xyz, vWallLocal) + uWallPlaneA.w < 0.0 || dot(uWallPlaneB.xyz, vWallLocal) + uWallPlaneB.w < 0.0) discard;`);
      };
    }
    this._fade(m, opacity);
    this._materials.push(m);
    return m;
  }

  _material(color, opacity) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
    this._fade(m, opacity);
    this._materials.push(m);
    return m;
  }

  _fade(material, opacity) {
    material.transparent = opacity < 1;
    material.opacity = opacity;
    material.depthWrite = opacity >= 1;
  }

  _clear() {
    for (const mesh of this._meshes) mesh.dispose();
    this._group.clear();
    this._meshes = [];
    this._geometries.forEach((g) => g.dispose());
    this._geometries = [];
    this._materials.forEach((m) => m.dispose());
    this._materials = [];
  }

  destroy() {
    clearInterval(this._timer);
    this.world.controls.removeEventListener('change', this._onZoom);
    this.world.scene.remove(this._label);
    this._label.element.remove();
    this._clear();
    this._boxGeometry.dispose();
    this.world.scene.remove(this._group);
  }
}
