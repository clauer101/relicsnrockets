/**
 * S13 — NEW: the view through the gate of the base. The camera stands in the courtyard behind
 * the open gate at eye level, the gate frames the picture, and the column of critters comes
 * marching up the path toward it. Focus pulls from the gate to the critters.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's13_gate_view',
  fixture: 'promo-late',
  duration: 6,
  fps: 60,
  doc: {
    title: 'Blick durch das Tor',
    chapter: '(Spannung)',
    camera: 'Kamera im Burghof hinter dem Tor, tief; Torbogen als Rahmen. Draußen marschiert die Kolonne auf das Tor zu, die Schärfe wandert vom Tor zu den Crittern. Langsames Heranschieben an das Tor.',
    params: {
      mood: 'Lichtstimmung', camBack: 'Abstand der Kamera hinter dem Tor (Felder, ins Innere)', height: 'Kamerahöhe',
      fov: 'Brennweite in Grad', count: 'Anzahl Critter in der Kolonne', speed: 'Marschtempo (Pfadfelder pro Sekunde)',
      spacing: 'Abstand der Critter (Pfadfelder)', lead: 'Pfadfelder, die der erste Critter schon gelaufen ist',
    },
  },
  params: { mood: 'dusk', camBack: 2.2, height: 0.5, fov: 40, count: 14, speed: 0.9, spacing: 0.8, lead: 38.5 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    const base = dir.base();
    look.shadowAround(base.center, 16);
    look.glow(0.45, 0.8);
    look.dof({ focus: 2, aperture: 0.0025, maxblur: 0.012 });
    look.bars(false);
    const critters = ['SPECOPS', 'SMALL_TANK', 'MOTORBIKE', 'SIEGE_TANK', 'MECH_WARRIOR'];
    await dir.preload({ critters });
    dir.march({ iids: critters, count: params.count, spacing: params.spacing, speed: params.speed, lead: params.lead });
  },

  camera(t, { dir, params }) {
    const g = dir.base().gate;
    const [ix, , iz] = g.inside;
    const [ox, , oz] = g.out;
    const back = params.camBack;
    const cam = (push) => [ix - ox * (back - push), params.height, iz - oz * (back - push)];
    const far = [g.pos[0] + ox * 6, 0.6, g.pos[2] + oz * 6];
    return handheld(keys([
      { t: 0, pos: cam(0), look: far, fov: params.fov, focus: back + 0.2 },
      { t: 3, pos: cam(0.35), look: far, fov: params.fov - 3, focus: back + 2 },
      { t: 6, pos: cam(0.7), look: far, fov: params.fov - 6, focus: back + 5 },
    ], { ease: 'smooth' }), { amount: 0.01, roll: 0.15 })(t);
  },
};
