/**
 * S18 — "Prevail…": the army reaches the gate, the life bar drops (about 31 → 7 of 48), the camera pushes in on
 * the gate and then on the bar.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's18_castle_life',
  fixture: 'promo-late',
  duration: 3.5,
  fps: 60,
  doc: {
    title: 'Burg unter Beschuss — Lebensleiste',
    chapter: 'Prevail…',
    camera: 'Schräg vor dem Tor: Die Critter erreichen das Tor, die Lebensleiste fällt auf 7 / 48. Die Kamera schiebt langsam auf das Tor zu.',
    params: { mood: 'Lichtstimmung', life0: 'Leben am Anfang des Shots (Anzeige)', life1: 'Leben am Ende', fov: 'Brennweite', warmup: 'Kampf-Vorlauf', leak: 'Schaden pro durchgekommenem Critter' },
  },
  params: { mood: 'storm', life0: 31, life1: 7, fov: 40, warmup: 12, leak: 2 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.5, 0.8);
    look.dof({ focus: 5, aperture: 0.002, maxblur: 0.01 });
    const critters = ['SPECOPS', 'SMALL_TANK', 'MOTORBIKE', 'DRONE', 'HELI', 'MECH_WARRIOR', 'SIEGE_TANK'];
    await dir.preload({ critters });
    await dir.startBattle({
      speedBoost: 5, damageBoost: 0.25, warmup: params.warmup, life: 60, leakDamage: params.leak,
      waves: [{ iid: 'SPECOPS', count: 16, start: 0, gap: 0.35 }, { iid: 'MOTORBIKE', count: 10, start: 0.5, gap: 0.5 }, { iid: 'DRONE', count: 12, start: 1, gap: 0.45 }, { iid: 'SMALL_TANK', count: 5, start: 1.5, gap: 1.0 }, { iid: 'HELI', count: 6, start: 2, gap: 0.8 }, { iid: 'MECH_WARRIOR', count: 3, start: 2.5, gap: 1.5 }, { iid: 'SIEGE_TANK', count: 3, start: 1, gap: 1.8 }],
    });
    look.bars(false);
    look.shadowAround(dir.base().center, 22);
    this.shown = params.life0;
    this.lifeAtStart = dir.battle.life;
  },

  update(t, dt, { look, dir, params }) {
    // the display counts down from life0 to life1 with the arrivals; never below life1
    const sim = dir.battle;
    const lost = this.lifeAtStart - sim.life;
    const target = Math.max(params.life1, params.life0 - lost);
    this.shown += (target - this.shown) * Math.min(1, dt * 6);
    look.lifeBar({ life: Math.round(this.shown), max: 48 });
  },

  camera(t, { dir, params }) {
    const g = dir.base().gate;
    const [gx, , gz] = g.pos;
    const [ox, , oz] = g.out;
    const side = [-oz, 0, ox];
    return handheld(keys([
      { t: 0, pos: [gx + ox * 5.5 + side[0] * 3, 1.5, gz + oz * 5.5 + side[2] * 3], look: [gx + ox * 1.5, 0.6, gz + oz * 1.5], fov: params.fov, focus: 6 },
      { t: 3.5, pos: [gx + ox * 3.2 + side[0] * 1.6, 1.1, gz + oz * 3.2 + side[2] * 1.6], look: [gx, 0.8, gz], fov: params.fov - 6, focus: 3.6 },
    ], { ease: 'smooth' }), { amount: 0.02, roll: 0.5 })(t);
  },
};
