/**
 * S21 — NEW: the land itself. Low over a lake, across fields and the river with its bridge, up over the forest
 * toward the camp on its hill, the lakes and the mountain range behind it.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's21_land_flight',
  fixture: 'promo-valley',
  duration: 4,
  fps: 60,
  doc: {
    title: 'Landschaftsflug',
    chapter: '(Prolog)',
    camera: 'Tief über den See, dann über Felder und den Fluss mit seiner Brücke; über dem Wald steigt die Kamera auf und zeigt das Lager auf seinem Hügel, die Seen und die Bergkette.',
    params: { mood: 'Lichtstimmung', fov: 'Brennweite', lowY: 'Flughöhe über dem See', topY: 'Endhöhe' },
  },
  params: { mood: 'dawn', fov: 50, lowY: 0.9, topY: 7.5 },

  async setup({ look, dir, params }) {
    look.showLand();
    look.mood(params.mood);
    look.glow(0.4, 0.8);
    look.dof(null);
    look.shadowAround(dir.at(4, 20), 26);
  },

  update(t, dt, { look, dir }) {
    look.shadowAround(dir.at(4, 30 - t * 6), 26); // the shadows travel with the camera
  },

  camera(t, { dir, params }) {
    const y = params.lowY;
    return handheld(keys([
      { t: 0, pos: dir.at(9.5, 43, y), look: [6, 1.6, 28], fov: params.fov },
      { t: 1.2, pos: dir.at(9.2, 35, y + 0.8), look: [5.2, 1.3, 20], fov: params.fov },
      { t: 2.4, pos: dir.at(6.6, 26.5, y + 1.9), look: [3.4, 1.2, 9], fov: params.fov },
      { t: 4, pos: dir.at(4.4, 15.5, params.topY), look: [2.6, 2.2, -10], fov: params.fov - 2 },
    ], { ease: (u) => u + 0.12 * Math.sin(Math.PI * 2 * u) / (Math.PI * 2) }), { amount: 0.03, roll: 0.6 })(t);
  },
};
