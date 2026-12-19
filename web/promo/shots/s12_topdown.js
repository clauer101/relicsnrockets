/**
 * S12 — straight down: a long stream of critters winds through the maze, the view slowly rotates.
 * (The game itself only knows a 55° view; this is the one top-down shot.)
 */

import { handheld } from '../cinema/rig.js';

export default {
  id: 's12_topdown',
  fixture: 'promo-late',
  duration: 5,
  fps: 60,
  doc: {
    title: 'Senkrechte Vogelperspektive',
    chapter: '(Spannung)',
    camera: 'Senkrecht von oben, langsame Drehung (Roll) und leichtes Absinken; die Kolonne windet sich durch das Labyrinth.',
    params: { mood: 'Lichtstimmung', height0: 'Starthöhe', height1: 'Endhöhe', turn: 'Drehung in Grad über den Shot', fov: 'Brennweite', count: 'Anzahl Critter', speed: 'Marschtempo' },
  },
  params: { mood: 'dusk', height0: 30, height1: 22, turn: 26, fov: 40, count: 30, speed: 1.6 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.4, 0.85);
    look.dof(null);
    look.bars(false);
    const critters = ['SPECOPS', 'MOTORBIKE', 'SMALL_TANK', 'SIEGE_TANK', 'HELI', 'MECH_WARRIOR'];
    await dir.preload({ critters });
    dir.march({ iids: critters, count: params.count, spacing: 1.25, speed: params.speed, lead: 12 });
    look.shadowAround(dir.mapCenter(), 24);
  },

  camera(t, { dir, params }) {
    const c = dir.mapCenter();
    const u = t / 5;
    const e = u * u * (3 - 2 * u);
    return handheld(() => ({
      pos: [c[0], params.height0 + (params.height1 - params.height0) * e, c[2] + 0.001],
      look: [c[0], 0, c[2]], fov: params.fov, roll: -params.turn / 2 + params.turn * e,
    }), { amount: 0.02, roll: 0.15 })(t);
  },
};
