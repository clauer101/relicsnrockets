/**
 * Cinema runtime (runs inside the page, next to window.__world).
 *
 *   const cinema = await startCinema();      // wraps the running world
 *   await cinema.loadShot('s01_fire_macro');  // imports shots/<id>.js, runs setup()
 *   cinema.seek(t);                           // camera pose of shot time t (the driver applies it per frame)
 *
 * The capture script (capture.mjs) freezes the virtual clock and steps it
 * frame by frame; nothing here depends on wall time.
 */

import { Look } from './look.js';
import { Director } from './director.js';
import { CameraRig } from './rig.js';

export async function startCinema() {
  const app = window.__world;
  if (!app?.ready) throw new Error('world is not ready');
  const look = new Look(app);
  await look.loadSky();
  const director = new Director(app);
  const rig = new CameraRig(app.world, look);
  await director.fixture(); // stages, harbors, bridge of the map
  const cinema = new Cinema(app, look, director, rig);
  window.__cinema = cinema;
  return cinema;
}

export class Cinema {
  constructor(app, look, director, rig) {
    this.app = app;
    this.look = look;
    this.dir = director;
    this.rig = rig;
    /** @type {object|null} the loaded shot module */
    this.shot = null;
    /** Free-form data a shot keeps between setup() and the per-frame hooks. */
    this.ctx = { app, look, dir: director, rig, cinema: this, format: 'wide' };
  }

  /**
   * Import and prepare a shot.
   * @param {string} id  file name in promo/shots (without .js)
   * @param {{format?:'wide'|'tall', params?:object}} [opts]  params override the shot's `params` (see SHOTLIST.md)
   */
  async loadShot(id, { format = 'wide', params = {} } = {}) {
    const mod = await import(/* @vite-ignore */ `/promo/shots/${id}.js`);
    const shot = mod.default;
    this.shot = shot;
    this.ctx.format = format;
    this.ctx.params = { ...(shot.params || {}), ...params };
    this.ctx.tall = format === 'tall';
    this.rig.fovScale = format === 'tall' ? 1.4 : 1;
    this.rig.t = 0;
    this.rig.use(null);
    await shot.setup(this.ctx);
    this.rig.use((t, c) => shot.camera(t, c), this.ctx);
    return { id: shot.id ?? id, duration: shot.duration, fps: shot.fps ?? 60 };
  }

  /** Placeholders still on screen (a model that did not load shows a capsule/box): must stay 0. */
  placeholders() {
    const app = this.app;
    let n = app.structures.stats().placeholders + (this.dir.outside?.placeholders ?? 0);
    for (const c of app.critters._items.values()) if (c.placeholder) n++;
    for (const b of app.buildings._items.values()) if (!b.object.userData.model) n++;
    return n;
  }

  /** Per-frame hook of the shot (scene changes over time); `t` in seconds of shot time. */
  update(t, dt) {
    this.rig.t = t;
    this.dir.time = t;
    this.dir.battle?.tick(dt);
    return this.shot?.update?.(t, dt, this.ctx);
  }
}
