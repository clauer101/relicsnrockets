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
 */

import * as THREE from 'three';
import { state as store } from '../../state.js';
import { eventBus } from '../../events.js';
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
    this._materials = [];
    world.renderer.localClippingEnabled = true;
    this._boxGeometry = new THREE.BoxGeometry(1, SEGMENT_HEIGHT, 0.45);
    state.on('tiles', () => this.sync());
    eventBus.on('state:summary', () => this.sync());
    eventBus.on('state:items', () => this.sync());
    this.sync();
  }

  /** Show `iid` on the outline as a preview (null: back to the built wall). */
  setPreview(iid) {
    this._preview = iid;
    this.sync();
  }

  /** Iid on the outline and its segment count (read by tests). */
  get shown() {
    return { iid: this._iid ?? null, segments: this._group.children.length };
  }

  sync() {
    const catalog = store.items?.catalog || {};
    const wall = this._preview
      ? { iid: this._preview, opacity: PREVIEW_OPACITY }
      : (w => w && { iid: w.iid, opacity: w.underConstruction ? CONSTRUCTION_OPACITY : 1 })(currentWall(store.summary, catalog));
    const pieces = wall ? wallPiecesFor(this.state.tiles) : [];
    const signature = wall
      ? `${wall.iid}|${wall.opacity}|${pieces.map((p) => `${p.key}:${p.corner}:${p.flip ? 1 : 0}`).join(';')}`
      : '';
    if (signature === this._signature) return;
    this._signature = signature;
    this._clear();
    this._iid = wall?.iid;
    if (!wall) {
      this.world.requestRender();
      return;
    }
    const opacity = wall.opacity;
    const segments = pieces.map((piece) => this._segment(piece, opacity));
    this._group.add(...segments.map((s) => s.group));
    this.world.requestRender();
    const model = catalog[wall.iid]?.model;
    if (model) this._showModel(model, segments, opacity, signature);
  }

  /** Piece pose: the origin is the owning tile's center, +z points out of the empire. */
  _segment({ x, z, yaw, clip, minus, plus }, opacity) {
    const origin = hexToWorld(0, 0, TILE_TOP);
    const group = new THREE.Group();
    group.position.set(origin.x + x, origin.y, origin.z + z);
    group.rotation.y = yaw;
    const box = new THREE.Mesh(this._boxGeometry, this._material(0x9a8f7c, opacity));
    box.position.set(0, SEGMENT_HEIGHT / 2, APOTHEM);
    box.castShadow = opacity >= 1;
    box.receiveShadow = true;
    group.add(box);
    return { group, box, clip, minus, plus };
  }

  async _showModel(model, segments, opacity, signature) {
    const flipModel = model.replace(/\.glb$/, '_flip.glb');
    let entries;
    try {
      const flipped = segments.some((s) => s.clip);
      const [normal, flip] = await Promise.all([
        this.models.get(model, 'building', 1, FIT),
        // A missing flip model is not an error: the normal one is used for every piece
        flipped ? this.models.get(flipModel, 'building', 1, FIT).catch(() => null) : null,
      ]);
      entries = { normal, flip };
    } catch (err) {
      console.warn(`[walls] ${model} failed to load, keeping placeholder:`, err.message);
      return;
    }
    if (signature !== this._signature) return; // another wall was shown while loading
    for (const segment of segments) {
      const { group, box, clip } = segment;
      const flipEntry = clip && entries.flip;
      const { object } = this.models.instantiate(flipEntry || entries.normal, PLACEMENT);
      // Without a flip model the normal one is used as it is: no clipping either
      const planes = flipEntry ? this._clipPlanes(segment) : null;
      object.traverse((o) => {
        if (!o.isMesh) return;
        o.material = Array.isArray(o.material) ? o.material.map((m) => this._own(m, opacity, planes)) : this._own(o.material, opacity, planes);
        o.castShadow = opacity >= 1;
        o.receiveShadow = true;
      });
      box.visible = false;
      group.add(object);
    }
    this.world.requestRender();
  }

  /**
   * World-space planes that cut a piece at the miter of its two corners (kept side: positive distance).
   * Local frame: x along the wall, z outward, the wall line at z = APOTHEM, corners at x = ±½.
   */
  _clipPlanes({ group, minus, plus }) {
    group.updateMatrixWorld(true);
    const plane = (sign, corner) => {
      const k = MITER_SIGN[corner] * MITER;
      const normal = new THREE.Vector3(-sign, 0, k * sign * sign).normalize();
      return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, new THREE.Vector3(sign * 0.5, 0, APOTHEM)).applyMatrix4(group.matrixWorld);
    };
    return [plane(1, plus), plane(-1, minus)];
  }

  /** Private, optionally translucent copy of a model material (the cached model stays untouched). */
  _own(source, opacity, planes = null) {
    const m = source.clone();
    if (planes) {
      m.clippingPlanes = planes;
      m.side = THREE.DoubleSide; // the cut opens the solid: show its inside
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
    this._group.clear();
    this._materials.forEach((m) => m.dispose());
    this._materials = [];
  }

  destroy() {
    this._clear();
    this._boxGeometry.dispose();
    this.world.scene.remove(this._group);
  }
}
