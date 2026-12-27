/**
 * S18 — "Prevail…": the army reaches the gate, the life bar drops (about 31 → 7 of 48), the camera pushes in on
 * the gate and then on the bar.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's18_castle_life',
  fixture: 'promo-valley',
  duration: 3.5,
  fps: 60,
  doc: {
    title: 'Burg unter Beschuss — Lebensleiste',
    chapter: 'Prevail…',
    camera: 'Schräg vor dem Tor: Die Critter erreichen das Tor, die Lebensleiste fällt auf 7 / 48. Die Kamera schiebt langsam auf das Tor zu.',
    params: { mood: 'Lichtstimmung', life0: 'Leben am Anfang des Shots (Anzeige)', life1: 'Leben am Ende', fov: 'Brennweite', warmup: 'Kampf-Vorlauf', from: 'Pfadschritt, an dem die Critter starten', leak: 'Schaden pro durchgekommenem Critter' },
  },
  params: { mood: 'storm', life0: 31, life1: 7, fov: 40, warmup: 8, from: 52, leak: 2 },

  async setup({ look, dir, params }) {
    await dir.stage(-1);
    look.showLand();
    look.mood(params.mood);
    look.glow(0.5, 0.8);
    look.dof({ focus: 5, aperture: 0.002, maxblur: 0.01 });
    const critters = ['SPECOPS', 'SMALL_TANK', 'MOTORBIKE', 'DRONE', 'HELI', 'MECH_WARRIOR', 'SIEGE_TANK'];
    await dir.preload({ critters });
    await dir.startBattle({
      speedBoost: 5, damageBoost: 0.25, warmup: params.warmup, life: 100000, leakDamage: params.leak, from: params.from,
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
    const at = (d, side, y) => dir.at(g.pos[0] + g.out[0] * d - g.out[2] * side, g.pos[2] + g.out[2] * d + g.out[0] * side, y);
    return handheld(keys([
      { t: 0, pos: at(5.5, 2.4, 1.9), look: at(1.2, 0, 0.6), fov: params.fov, focus: 5.5 },
      { t: 3.5, pos: at(3.4, 1.4, 1.3), look: at(0, 0, 0.8), fov: params.fov - 4, focus: 3.6 },
    ], { ease: 'smooth' }), { amount: 0.02, roll: 0.5 })(t);
  },
};
