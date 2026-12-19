/**
 * S09 — projectile moment: a cannon tower fires, the hit is seen in slow motion from the side of the path.
 * (The game's own shot sprites fly the whole arc; the battle clock runs at a fraction of real time.)
 */

import { keys, handheld, chase } from '../cinema/rig.js';

export default {
  id: 's09_cannon_slowmo',
  fixture: 'promo-growth',
  duration: 4,
  fps: 60,
  doc: {
    title: 'Kanonenschuss in Zeitlupe',
    chapter: 'Evolve through the Eras',
    camera: 'Seitlich tief am Pfad: Die Kamera begleitet einen Ritter, ein Kanonenturm schießt, Zeitlupe (Kampf-Uhr 0,25×) bis zum Treffer.',
    params: { mood: 'Lichtstimmung', fov: 'Brennweite', slow: 'Zeitlupe-Faktor (1 = normal)', slowFrom: 'Beginn der Zeitlupe (s)', slowTo: 'Ende der Zeitlupe (s)', warmup: 'Kampf-Vorlauf (s)' },
  },
  params: { mood: 'dusk', fov: 40, slow: 0.22, slowFrom: 0.8, slowTo: 3.2, warmup: 9 },

  async setup({ look, dir, params }) {
    await dir.stage(7);
    await dir.settle();
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.5, 0.75);
    look.dof({ focus: 3, aperture: 0.003, maxblur: 0.012 });
    const critters = ['KNIGHT', 'CRUSADER', 'SAMURAI'];
    await dir.preload({ critters });
    await dir.startBattle({
      speedBoost: 3, damageBoost: 1.2, warmup: params.warmup, life: 48, healthFactor: 2.5,
      waves: [{ iid: 'KNIGHT', count: 5, start: 0, gap: 1.4 }, { iid: 'CRUSADER', count: 4, start: 0.7, gap: 1.4 }, { iid: 'SAMURAI', count: 3, start: 1.2, gap: 1.8 }],
    });
    look.bars(false);
    look.shadowAround(dir.along(0.5), 14);
    this.lookAt = dir.along(0.5);
    this.cid = null;
    this.cam = null;
  },

  update(t, dt, { dir, app, params }) {
    const sim = dir.battle;
    // slow motion ramps in and out
    const k = (x) => Math.max(0, Math.min(1, x));
    const into = k((t - params.slowFrom) / 0.5);
    const out = k((t - params.slowTo) / 0.6);
    sim.slow(1 + (params.slow - 1) * into * (1 - out));
    if (this.cid == null || !sim.critters.some((c) => c.cid === this.cid)) {
      this.cid = sim.find('KNIGHT') ?? sim.find('CRUSADER');
    }
  },

  camera(t, ctx) {
    const { app, params } = ctx;
    if (!this.cam || this.camCid !== this.cid) {
      this.cam = chase(() => (this.cid != null ? app.critters.poseOf(this.cid) : null), { back: -3.0, side: 0.9, height: 0.7, ahead: 0, lookY: 0.45, rate: 6, fov: params.fov });
      this.camCid = this.cid;
    }
    const p = this.cam(t);
    return p ? handheld(() => p, { amount: 0.01 })(t) : { pos: [0, 5, 5], look: [0, 0, 0], fov: params.fov };
  },
};
