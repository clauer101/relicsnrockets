/**
 * S17 — speed ramp: time drops to 0.15×, the camera hangs beside a siege tank while the missiles pass slowly,
 * then time snaps back to full speed.
 */

import { chase, handheld } from '../cinema/rig.js';

const k = (x) => Math.max(0, Math.min(1, x));

export default {
  id: 's17_speed_ramp',
  fixture: 'promo-late',
  duration: 4,
  fps: 60,
  doc: {
    title: 'Speed-Ramp',
    chapter: 'And in the End',
    camera: 'Seitliche Begleitung eines Siege Tanks; die Zeit fällt in 0,4 s auf 0,15×, bleibt dort und springt zurück auf 1× (hartes Ausblenden der Zeitlupe).',
    params: { slow: 'Zeitlupe-Faktor', slowFrom: 'Start der Rampe (s)', slowTo: 'Ende der Zeitlupe (s)', side: 'seitlicher Abstand', height: 'Kamerahöhe', fov: 'Brennweite', warmup: 'Kampf-Vorlauf', mood: 'Lichtstimmung' },
  },
  params: { slow: 0.15, slowFrom: 0.9, slowTo: 3.0, side: 0.9, height: 0.65, fov: 46, warmup: 9, mood: 'storm' },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.55, 0.75);
    look.dof({ focus: 3, aperture: 0.003, maxblur: 0.012 });
    const critters = ['SIEGE_TANK', 'SPECOPS', 'SMALL_TANK', 'DRONE', 'MECH_WARRIOR', 'MOTORBIKE'];
    await dir.preload({ critters });
    await dir.startBattle({
      speedBoost: 4, damageBoost: 1.0, warmup: params.warmup, life: 48, healthFactor: 4,
      waves: [{ iid: 'SIEGE_TANK', count: 3, start: 0, gap: 1.5 }, { iid: 'SPECOPS', count: 8, start: 0.5, gap: 0.6 }, { iid: 'SMALL_TANK', count: 3, start: 0.8, gap: 1.5 }, { iid: 'DRONE', count: 6, start: 1, gap: 0.7 }, { iid: 'MECH_WARRIOR', count: 2, start: 1.5, gap: 2 }, { iid: 'MOTORBIKE', count: 5, start: 2, gap: 0.8 }],
    });
    look.bars(false);
    look.shadowAround(dir.base().center, 24);
    this.cam = null;
  },

  update(t, dt, { dir, params }) {
    const down = k((t - params.slowFrom) / 0.4);
    const up = k((t - params.slowTo) / 0.12);
    dir.battle.slow(1 + (params.slow - 1) * down * (1 - up));
  },

  camera(t, { app, dir, params }) {
    const cid = dir.battle.find('SIEGE_TANK') ?? this.cid;
    this.cid = cid;
    this.cam ??= chase(() => (this.cid != null ? app.critters.poseOf(this.cid) : null), { back: -2.8, side: params.side, height: params.height, ahead: 0, lookY: 0.55, rate: 6, fov: params.fov });
    const p = this.cam(t);
    return p ? handheld(() => p, { amount: 0.008, roll: 0.3 })(t) : { pos: [0, 6, 6], look: [0, 0, 0], fov: params.fov };
  },
};
