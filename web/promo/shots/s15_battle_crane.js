/**
 * S15 — "And in the End": crane flight from behind the attacking army into the big future base.
 * The drop of the future track hits here; every tower fires.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's15_battle_crane',
  fixture: 'promo-valley',
  duration: 5,
  fps: 60,
  doc: {
    title: 'And in the End — Kran über die Armee',
    chapter: 'And in the End',
    camera: 'Startet hoch hinter der Armee über dem Labyrinth und senkt sich in einem Bogen über die Critter bis vor die Base auf ihrem Hügel; dahinter der See.',
    params: {
      mood: 'Lichtstimmung (day, dawn, golden, dusk, storm)',
      startBack: 'Abstand der Startposition hinter dem Tor, in Feldern',
      startHeight: 'Starthöhe der Kamera',
      endHeight: 'Endhöhe der Kamera',
      fov: 'Brennweite (Grad, kleiner = Tele)',
      speedBoost: 'Tempo der Critter (Spiel-Tempo × Wert)',
      damageBoost: 'Schaden der Türme (× Wert) — höher = die Armee fällt schneller',
      from: 'Pfadschritt, an dem die Critter starten',
      warmup: 'Sekunden Kampf, die schon vor dem ersten Bild gelaufen sind',
    },
  },
  params: { mood: 'storm', startBack: 12, startHeight: 5.6, endHeight: 3.9, fov: 44, speedBoost: 4, damageBoost: 1.1, warmup: 9, from: 52 },

  async setup({ look, dir, params }) {
    await dir.stage(-1);
    look.showLand();
    look.mood(params.mood);
    const base = dir.base();
    look.shadowAround(base.center, 18);
    look.glow(0.4, 0.8);
    const critters = ['SPECOPS', 'SMALL_TANK', 'MECH_WARRIOR', 'DRONE', 'HELI', 'SIEGE_TANK', 'MOTORBIKE'];
    await dir.preload({ critters });
    await dir.startBattle({
      speedBoost: params.speedBoost, damageBoost: params.damageBoost, warmup: params.warmup, life: 48, from: params.from,
      waves: [
        { iid: 'SPECOPS', count: 34, start: 0, gap: 0.45 },
        { iid: 'SMALL_TANK', count: 9, start: 1, gap: 1.6 },
        { iid: 'MOTORBIKE', count: 14, start: 1.5, gap: 0.9 },
        { iid: 'MECH_WARRIOR', count: 6, start: 2, gap: 2.2 },
        { iid: 'DRONE', count: 12, start: 3, gap: 0.9 },
        { iid: 'SIEGE_TANK', count: 7, start: 2, gap: 1.9 },
        { iid: 'HELI', count: 7, start: 4, gap: 1.4 },
      ],
    });
  },

  camera(t, { dir, params }) {
    const { gate: g, center: c } = dir.base();
    const at = (d, side, y) => [g.pos[0] + g.out[0] * d - g.out[2] * side, y, g.pos[2] + g.out[2] * d + g.out[0] * side];
    return handheld(keys([
      { t: 0, pos: at(params.startBack, -2, params.startHeight), look: at(-1, 0, 2.6), fov: params.fov },
      { t: 2.5, pos: at(7, -1.5, params.startHeight - 1.2), look: at(-1, 0, 2.2), fov: params.fov },
      { t: 5, pos: at(4.4, -0.8, params.endHeight), look: [c[0], c[1] + 1.1, c[2]], fov: params.fov - 4 },
    ], { ease: 'smooth' }), { amount: 0.025, roll: 0.3 })(t);
  },
};
