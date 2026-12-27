/**
 * S11 — FPV drone flight: low over the lake to the container port, through the quarter behind it, over the maze and
 * the city gate, then up in a wide turn to the view of the whole city between lake and mountains.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's11_drone_flight',
  fixture: 'promo-valley',
  duration: 7,
  fps: 60,
  doc: {
    title: 'Drohnenflug durch die große Stadt',
    chapter: 'Evolve through the Eras',
    camera: 'FPV: tief über den See auf den Container Port zu, durch das Viertel dahinter, über das Labyrinth und das Stadttor hinaus, dann im weiten Bogen steil hinauf zur Gesamtansicht zwischen See und Bergen.',
    params: { mood: 'Lichtstimmung', fov: 'Brennweite', lowY: 'Flughöhe über dem See', topY: 'Endhöhe' },
  },
  params: { mood: 'golden', fov: 58, lowY: 1.0, topY: 13 },

  async setup({ look, dir, params }) {
    await dir.stage(-1);
    look.showLand();
    look.mood(params.mood);
    look.shadowAround(dir.at(2, 2), 27);
    look.glow(0.35, 0.82);
    look.dof(null);
    look.bars(false);
    const critters = ['SPECOPS', 'MOTORBIKE', 'SMALL_TANK'];
    await dir.preload({ critters });
    await dir.settle();
    dir.march({ iids: critters, count: 44, spacing: 1.5, speed: 1.0, lead: 66 });
  },

  camera(t, { dir, params }) {
    const { fov } = params;
    return handheld(keys([
      { t: 0, pos: [16.4, 0.3 + params.lowY, -12.6], look: [11.4, 1.1, -2], fov },
      { t: 1.3, pos: [13.8, 0.7 + params.lowY, -5.4], look: [9.8, 1.0, 1.2], fov },
      { t: 2.4, pos: dir.at(10.4, 1.6, 2.7), look: [7.6, 0.8, 11], fov },
      { t: 3.4, pos: dir.at(6.8, 8.8, 2.9), look: [4.4, 1.0, 19], fov },
      { t: 4.2, pos: dir.at(4.4, 15, 3.3), look: [0.5, 1.0, 26], fov },
      { t: 4.9, pos: dir.at(1.6, 20.6, 4.8), look: [-8.5, 1.2, 21], fov: fov - 2 },
      { t: 5.7, pos: dir.at(-3, 24.5, 7.6), look: [-6.5, 1.0, 9], fov: fov - 8 },
      { t: 7, pos: [-7, params.topY, 28.5], look: [0.5, 0.8, 0], fov: 42 },
    ], { ease: (u) => u - 0.06 * Math.sin(Math.PI * 2 * u) / (Math.PI * 2) }), { amount: 0.03, roll: 0.9, speed: 1.1 })(t);
  },
};
