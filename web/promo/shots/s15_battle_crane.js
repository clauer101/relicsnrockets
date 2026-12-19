/**
 * S15 — "And in the End": crane flight from behind the attacking army into the big future base.
 * The drop of the future track hits here; every tower fires.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's15_battle_crane',
  fixture: 'promo-late',
  duration: 5,
  fps: 60,
  doc: {
    title: 'And in the End — Kran über die Armee',
    chapter: 'And in the End',
    camera: 'Startet tief hinter der Armee auf dem langen Zielgeraden-Korridor und steigt in einem Bogen über die Critter bis zur Base, die Linse leicht von oben.',
    params: {
      mood: 'Lichtstimmung (day, dawn, golden, dusk, storm)',
      startBack: 'Abstand der Startposition hinter dem Tor, in Feldern',
      startHeight: 'Starthöhe der Kamera',
      endHeight: 'Endhöhe der Kamera',
      fov: 'Brennweite (Grad, kleiner = Tele)',
      speedBoost: 'Tempo der Critter (Spiel-Tempo × Wert)',
      damageBoost: 'Schaden der Türme (× Wert) — höher = die Armee fällt schneller',
      warmup: 'Sekunden Kampf, die schon vor dem ersten Bild gelaufen sind',
    },
  },
  params: { mood: 'storm', startBack: 11, startHeight: 5.5, endHeight: 4.2, fov: 40, speedBoost: 5, damageBoost: 2, warmup: 16 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    const base = dir.base();
    look.shadowAround(base.center, 18);
    look.glow(0.4, 0.8);
    const critters = ['SPECOPS', 'SMALL_TANK', 'MECH_WARRIOR', 'DRONE', 'HELI', 'SIEGE_TANK', 'MOTORBIKE'];
    await dir.preload({ critters });
    await dir.startBattle({
      speedBoost: params.speedBoost, damageBoost: params.damageBoost, warmup: params.warmup, life: 48,
      waves: [
        { iid: 'SPECOPS', count: 14, start: 0, gap: 0.7 },
        { iid: 'SMALL_TANK', count: 5, start: 1, gap: 2.4 },
        { iid: 'MOTORBIKE', count: 8, start: 2, gap: 1.0 },
        { iid: 'MECH_WARRIOR', count: 3, start: 5, gap: 4 },
        { iid: 'DRONE', count: 10, start: 4, gap: 0.8 },
        { iid: 'SIEGE_TANK', count: 3, start: 3, gap: 3 },
        { iid: 'HELI', count: 5, start: 6, gap: 1.5 },
      ],
    });
  },

  camera(t, { dir, params }) {
    const g = dir.base().gate;
    const [gx, , gz] = g.pos;
    const [ox, , oz] = g.out;
    const bc = dir.base().center;
    return handheld(keys([
      { t: 0, pos: [gx + ox * params.startBack, params.startHeight, gz + oz * params.startBack], look: [gx + ox * 3, 0.6, gz + oz * 3], fov: params.fov },
      { t: 2.5, pos: [gx + ox * 7, params.startHeight - 1.5, gz + oz * 7], look: [gx + ox * 1.5, 0.8, gz + oz * 1.5], fov: params.fov },
      { t: 5, pos: [gx + ox * 3.2, params.endHeight - 2.4, gz + oz * 3.2], look: [bc[0], 1.2, bc[2]], fov: params.fov - 6 },
    ], { ease: 'smooth' }), { amount: 0.025, roll: 0.3 })(t);
  },
};
