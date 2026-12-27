/**
 * Critters outside the city: a column that comes over the bridge, through the city gate and on into the maze.
 *
 * The game only knows critters on the path inside the empire. For the camera a second critter layer of the game
 * walks a longer path: a curve through the open land, the doorway of the gate, then the ordinary path.
 * Staged for the promo (see DREHBUCH.md).
 */

import * as THREE from 'three';
import { CrittersLayer } from '/js/world/scene/critters.js';
import { BattleState } from '/js/world/state/battle_state.js';
import { walkProfile } from '/js/world/scene/base_ramp.js';
import { groundHeight } from '/js/world/scene/ground.js';
import { hexToPixel } from '/js/lib/hex.js';
import { spline } from '/promo/tools/land.mjs';
import { Column } from './column.js';

const STEP = Math.sqrt(3); // world units per path step
const TILE_TOP = 0.3;

/** World point → fractional hex. */
const toHex = ([x, z]) => ({ q: x / 1.5, r: z / STEP - x / 3 });

/** Points every STEP world units (as near as the length allows) along a curve, both ends included. */
function evenly(points) {
  const dense = spline(points, 0.05);
  const length = [0];
  for (let i = 1; i < dense.length; i++) length.push(length[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  const total = length[length.length - 1];
  const n = Math.max(1, Math.round(total / STEP));
  let k = 0;
  return Array.from({ length: n + 1 }, (_, i) => {
    while (k < dense.length - 1 && length[k] < (total * i) / n - 1e-9) k++;
    return dense[k];
  });
}

export class Approach {
  /**
   * @param {object} app  window.__world
   * @param {import('./director.js').Director} dir
   * @param {{points:number[][], bridge?:{q:number, r:number}|null}} way  points: [x, z] from far away to the last point
   *   in front of the gate; bridge: hex of a bridge on the way (the column walks on its deck)
   * @param {object} column  see Column
   */
  constructor(app, dir, { points, bridge = null }, column) {
    const { state } = dir;
    const inner = state.path.slice(1);
    const door = dir.cityGate();
    const flat = ([x, , z]) => [x, z];
    const outside = evenly([...points, flat(dir.atGate(1.2)), flat(door.pos), flat(dir.hex(inner[0].q, inner[0].r))]);
    this.path = [...outside.slice(0, -1).map(toHex), ...inner];
    /** Path steps from the start of the column's way to the doorway of the gate. */
    this.gateStep = outside.length - 1 - Math.hypot(door.pos[0] - dir.hex(inner[0].q, inner[0].r)[0], door.pos[2] - dir.hex(inner[0].q, inner[0].r)[2]) / STEP;
    this.battle = new BattleState();
    this.battle.paused = true;
    this.column = new Column(column, this.path.length - 1, 900000);
    const map = { path: this.path, tiles: state.tiles, gated: new Map(), on: () => {} };
    this.layer = new CrittersLayer(app.world, map, this.battle, app.models, { catalog: app.critters.catalog, rulers: app.critters.rulers });
    const ground = walkProfile(this.path, state.tiles, new Map());
    const deck = bridge && this._deck(app, bridge);
    this.layer._profile = {
      heightAt: (u) => {
        const h = ground.heightAt(u);
        if (!deck) return h;
        const a = this.path[Math.min(this.path.length - 1, Math.floor(u))];
        const b = this.path[Math.min(this.path.length - 1, Math.floor(u) + 1)];
        const f = u - Math.floor(u);
        const p = hexToPixel(a.q + (b.q - a.q) * f, a.r + (b.r - a.r) * f, 1);
        return Math.max(h, deck(p.x, p.y));
      },
    };
    this._stop = app.world.addTicker((dt) => { this.sync(dir.time); this.layer.update(dt); });
    this.sync(0);
  }

  /** Height of the bridge deck above the tile surface at (x, z), sampled once from the drawn bridge. */
  _deck(app, { q, r }) {
    const c = hexToPixel(q, r, 1);
    const meshes = [];
    for (const [name, parts] of app.terrain._models) {
      if (!name.startsWith('bridge_') || !parts) continue;
      for (const im of app.terrain._meshes) if (parts.some((p) => p.geometry === im.geometry || im.geometry.uuid === p.geometry.uuid)) meshes.push(im);
    }
    const ray = new THREE.Raycaster();
    const N = 24;
    const heights = Array.from({ length: N + 1 }, (_, i) => {
      const z = c.y + ((i / N) * 2 - 1) * (STEP / 2 + 0.1);
      ray.set(new THREE.Vector3(c.x, 6, z), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObjects(meshes.length ? meshes : app.terrain._meshes, false)[0];
      return hit ? Math.max(0, hit.point.y - TILE_TOP) : 0;
    });
    this.deckHeights = heights;
    return (x, z) => {
      const at = ((z - c.y) / (STEP / 2 + 0.1) + 1) / 2;
      if (Math.abs(x - c.x) > 0.7 || at < 0 || at > 1) return -Infinity;
      const i = Math.min(N - 1, Math.floor(at * N));
      return heights[i] + (heights[i + 1] - heights[i]) * (at * N - i);
    };
  }

  sync(time) {
    if (time > 0) this.battle.paused = false;
    this.battle.applyUpdate({ ...this.column.at(time), elapsed_ms: time * 1000 });
  }

  /** World position of path step `u` on the way (fractional), y above the ground. */
  along(u, y = 0) {
    const i = Math.min(this.path.length - 2, Math.max(0, Math.floor(u)));
    const [a, b, f] = [this.path[i], this.path[i + 1], u - i];
    const p = hexToPixel(a.q + (b.q - a.q) * f, a.r + (b.r - a.r) * f, 1);
    return [p.x, TILE_TOP + groundHeight(p.x, p.y) + y, p.y];
  }

  /** Ground position and heading of the n-th critter of the column, or null (gone or not there yet). */
  pose(n) {
    return this.layer.poseOf(this.column.cid0 + n);
  }

  get placeholders() {
    return [...this.layer._items.values()].filter((i) => i.placeholder).length;
  }

  dispose() {
    this._stop?.();
    this.layer.clear();
  }
}
