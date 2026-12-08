/**
 * Ruler mode: a 3rd-person camera riding behind the player's own ruler.
 *
 * While the own ruler (battle critter with is_ruler and owner_uid = own uid) is
 * on the battlefield — in a replay any ruler — a "Ruler mode" button shows on the map. Clicking it flies
 * the camera smoothly to a pose behind and above the ruler, looking ahead along
 * its heading, and follows it. When the ruler dies or reaches the castle (it
 * leaves battle.critters), the button is pressed again or Esc, the camera flies
 * back to the bird's-eye view it left.
 *
 * States: 'bev' → 'in' (flying in) → 'follow' → 'out' (flying back) → 'bev'.
 */

import * as THREE from 'three';
import { state as store } from '../../state.js';
import { isRulerCritter } from '../scene/critters.js';

const FLY_S = 1.2;          // duration of the flight in and out
const BACK = 5;             // camera distance behind the ruler
const HEIGHT = 2.2;         // camera height above the ruler's ground position
const AHEAD = 4;            // look-at distance ahead of the ruler
const LOOK_Y = 0.6;         // look-at height
const FOLLOW_RATE = 6;      // follow smoothing (1/s)

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export class RulerCamController {
  /**
   * @param {object} d
   * @param {import('../scene/world_scene.js').WorldScene} d.world
   * @param {import('../state/battle_state.js').BattleState} d.battle
   * @param {import('../scene/critters.js').CrittersLayer} d.critters
   * @param {HTMLElement} d.root  overlay root the button is added to
   * @param {boolean} [d.anyRuler]  replay: ride with any ruler, not only the own one
   */
  constructor({ world, battle, critters, root, anyRuler = false }) {
    this.world = world;
    this.anyRuler = anyRuler;
    this.battle = battle;
    this.critters = critters;
    this.mode = 'bev';
    this._cid = null;
    this._saved = null;
    this._t = 0;
    this._from = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
    this._follow = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
    this._goal = { pos: new THREE.Vector3(), look: new THREE.Vector3() };
    this._look = new THREE.Vector3();
    this._shown = null;

    this.btn = document.createElement('button');
    this.btn.type = 'button';
    this.btn.className = 'btn ruler-mode-btn';
    this.btn.hidden = true;
    this.btn.addEventListener('click', () => (this.mode === 'bev' ? this.enter() : this.exit()));
    root.appendChild(this.btn);
    this._onKey = (e) => { if (e.key === 'Escape' && (this.mode === 'in' || this.mode === 'follow')) this.exit(); };
    window.addEventListener('keydown', this._onKey);
    this._driver = (dt) => this._drive(dt);
    this._render();
  }

  /** The ruler to ride with: the own one; in a replay any ruler (own first). null = none. */
  _findRuler() {
    const uid = store.summary?.uid;
    let any = null;
    for (const [cid, c] of this.battle.critters) {
      if (!isRulerCritter(c)) continue;
      if (uid != null && c.owner_uid === uid) return cid;
      any ??= cid;
    }
    return this.anyRuler ? any : null;
  }

  /** Per battle frame and after the layers were cleared: button visibility. */
  update() {
    if (this.mode === 'bev') this._cid = this._findRuler();
    this._render();
  }

  enter() {
    if (this.mode !== 'bev' || this._cid == null || !this._goalOf(this._cid)) return;
    this._saved = this.world.saveView();
    this._from.pos.copy(this.world.camera.position);
    this._from.look.copy(this.world.controls.target);
    this._follow.pos.copy(this._goal.pos);
    this._follow.look.copy(this._goal.look);
    this._t = 0;
    this.mode = 'in';
    this.world.setCameraDriver(this._driver);
    this._render();
  }

  exit() {
    if (this.mode !== 'in' && this.mode !== 'follow') return;
    this._from.pos.copy(this.world.camera.position);
    this._from.look.copy(this._look);
    this._t = 0;
    this.mode = 'out';
    this._render();
  }

  /** Follow pose of a ruler into this._goal; false when it is not drawn. */
  _goalOf(cid) {
    const pose = this.critters.poseOf(cid);
    if (!pose) return false;
    const fx = Math.sin(pose.yaw);
    const fz = Math.cos(pose.yaw);
    const p = pose.position;
    this._goal.pos.set(p.x - fx * BACK, p.y + HEIGHT, p.z - fz * BACK);
    this._goal.look.set(p.x + fx * AHEAD, p.y + LOOK_Y, p.z + fz * AHEAD);
    return true;
  }

  _drive(dt) {
    const cam = this.world.camera;
    if (this.mode !== 'out') {
      if (!this.battle.critters.has(this._cid) || !this._goalOf(this._cid)) {
        this.exit(); // died, reached the castle or the battle was cleared
      } else {
        const k = 1 - Math.exp(-FOLLOW_RATE * dt);
        this._follow.pos.lerp(this._goal.pos, k);
        this._follow.look.lerp(this._goal.look, k);
      }
    }

    if (this.mode === 'follow') {
      cam.position.copy(this._follow.pos);
      this._look.copy(this._follow.look);
    } else {
      this._t = Math.min(1, this._t + dt / FLY_S);
      const e = ease(this._t);
      const to = this.mode === 'in' ? this._follow : { pos: this._saved.position, look: this._saved.target };
      cam.position.lerpVectors(this._from.pos, to.pos, e);
      this._look.lerpVectors(this._from.look, to.look, e);
      if (this._t >= 1) {
        if (this.mode === 'out') return this._finish();
        this.mode = 'follow';
      }
    }
    this.world.controls.target.copy(this._look);
    cam.lookAt(this._look);
  }

  _finish() {
    this.world.setCameraDriver(null);
    this.world.restoreView(this._saved);
    this._saved = null;
    this.mode = 'bev';
    this.update();
  }

  _render() {
    const riding = this.mode === 'in' || this.mode === 'follow';
    const hidden = !(riding || (this.mode === 'bev' && this._cid != null));
    const key = `${hidden}|${riding}`;
    if (key === this._shown) return; // runs every frame: touch the DOM only on changes
    this._shown = key;
    this.btn.hidden = hidden;
    this.btn.textContent = riding ? '🗺️ Exit ruler mode' : '👑 Ruler mode';
    this.btn.setAttribute('aria-pressed', String(riding));
  }

  destroy() {
    window.removeEventListener('keydown', this._onKey);
    this.btn.remove();
  }
}
