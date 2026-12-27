/**
 * S12 — straight down: a long stream of critters winds through the maze, the view slowly rotates.
 * (The game itself only knows a 55° view; this is the one top-down shot.)
 */

import { handheld } from '../cinema/rig.js';

export default {
  id: 's12_topdown',
  fixture: 'promo-valley',
  duration: 5,
  fps: 60,
  doc: {
    title: 'Senkrechte Vogelperspektive',
    chapter: '(Spannung)',
    camera: 'Senkrecht von oben, langsame Drehung (Roll) und leichtes Absinken; die Kolonne windet sich durch das geschwungene Labyrinth zwischen See, Fluss und Wald.',
    params: { mood: 'Lichtstimmung', height0: 'Starthöhe', height1: 'Endhöhe', turn: 'Drehung in Grad über den Shot', fov: 'Brennweite', count: 'Anzahl Critter', speed: 'Marschtempo' },
  },
  params: { mood: 'dusk', height0: 47, height1: 34, turn: 26, fov: 40, count: 60, speed: 1.6 },

  async setup({ look, dir, params }) {
    await dir.stage(-1);
    look.showLand();
    look.mood(params.mood, { fog: [80, 220], sun: [-18, 12, -10], sunColor: 0xffc08c, sunIntensity: 3.4, hemiIntensity: 1.5, exposure: 1.2 });
    look.glow(0.4, 0.85);
    look.dof(null);
    look.bars(false);
    const critters = ['SPECOPS', 'MOTORBIKE', 'SMALL_TANK', 'SIEGE_TANK', 'HELI', 'MECH_WARRIOR'];
    await dir.preload({ critters });
    dir.march({ iids: critters, count: params.count, spacing: 1.25, speed: params.speed, lead: 74 });
    await dir.settle();
    look.shadowAround(dir.at(0, 1), 30);
  },

  camera(t, { dir, params }) {
    const c = dir.at(0, 2.2);
    const u = t / 5;
    const e = u * u * (3 - 2 * u);
    return handheld(() => ({
      pos: [c[0], params.height0 + (params.height1 - params.height0) * e, c[2] + 0.6],
      look: [c[0], 0, c[2]], fov: params.fov, roll: -params.turn / 2 + params.turn * e,
    }), { amount: 0.02, roll: 0.15 })(t);
  },
};
