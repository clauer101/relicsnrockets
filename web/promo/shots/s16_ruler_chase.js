/**
 * S16 — ruler-mode style chase camera: the camera rides behind a Mech Warrior as it storms through the
 * crossfire (same follow rules as the game's ruler mode, see cinema/rig.js chase()).
 */

import { chase, handheld } from '../cinema/rig.js';

export default {
  id: 's16_ruler_chase',
  fixture: 'promo-valley',
  duration: 3.5,
  fps: 60,
  doc: {
    title: 'Ruler-Mode Verfolgerkamera',
    chapter: 'And in the End',
    camera: 'Verfolgerkamera wie der Ruler-Mode des Spiels: hinter einem Mech Warrior, leicht über ihm, Schüsse fliegen vorbei.',
    params: { target: 'Critter-Typ, dem die Kamera folgt', back: 'Abstand hinter dem Ziel', height: 'Höhe über dem Ziel', ahead: 'Blickpunkt vor dem Ziel', rate: 'Trägheit der Kamera (größer = strammer)', warmup: 'Kampf-Vorlauf (s)', from: 'Pfadschritt, an dem die Critter starten', fov: 'Brennweite', mood: 'Lichtstimmung' },
  },
  params: { target: 'MECH_WARRIOR', back: 2.2, height: 1.5, ahead: 3.5, rate: 9, warmup: 5, from: 46, fov: 55, mood: 'storm' },

  async setup({ look, dir, params }) {
    await dir.stage(-1);
    look.showLand();
    look.mood(params.mood);
    look.glow(0.5, 0.8);
    look.dof({ focus: 3, aperture: 0.0015, maxblur: 0.008 });
    const critters = ['MECH_WARRIOR', 'SPECOPS', 'SMALL_TANK', 'DRONE', 'MOTORBIKE', 'SIEGE_TANK'];
    await dir.preload({ critters });
    await dir.startBattle({
      speedBoost: 3, damageBoost: 1.2, warmup: params.warmup, life: 48, healthFactor: 5, from: params.from,
      waves: [{ iid: 'MECH_WARRIOR', count: 1, start: 0, ruler: false }, { iid: 'SPECOPS', count: 10, start: 0.3, gap: 0.5 }, { iid: 'SMALL_TANK', count: 4, start: 0.5, gap: 1.5 }, { iid: 'DRONE', count: 8, start: 0, gap: 0.6, from: params.from + 9 }, { iid: 'MOTORBIKE', count: 6, start: 1.5, gap: 0.8 }, { iid: 'SIEGE_TANK', count: 3, start: 1, gap: 2 }],
    });
    look.bars(false);
    look.shadowAround(dir.at(-2, 0), 26);
    this.cam = null;
  },

  camera(t, { app, dir, params }) {
    const cid = dir.battle.find(params.target) ?? this.cid;
    this.cid = cid;
    this.cam ??= chase(() => (this.cid != null ? app.critters.poseOf(this.cid) : null), { back: params.back, height: params.height, ahead: params.ahead, rate: params.rate, fov: params.fov });
    const p = this.cam(t);
    return p ? handheld(() => p, { amount: 0.02, roll: 0.5, speed: 1.4 })(t) : { pos: [0, 6, 6], look: [0, 0, 0], fov: params.fov };
  },
};
