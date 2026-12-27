/**
 * S02 — crane move: from the camp up and over the earth wall with its first gate; the valley opens behind it.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's02_crane_small',
  fixture: 'promo-valley',
  duration: 3.5,
  fps: 60,
  doc: {
    title: 'Kranfahrt über das Lager',
    chapter: '(Prolog)',
    camera: 'Aus dem Lager steigt die Kamera in einem Bogen auf: der kurze Pfad, der Erdwall mit dem ersten Tor, dahinter öffnet sich das Tal mit Seen und Bergen.',
    params: { mood: 'Lichtstimmung', endHeight: 'Endhöhe der Kamera', fov: 'Brennweite in Grad' },
  },
  params: { mood: 'dawn', endHeight: 7.5, fov: 40 },

  async setup({ look, dir, params }) {
    look.showLand();
    look.mood(params.mood);
    look.shadowAround(dir.base().center, 18);
    look.glow(0.4, 0.8);
    look.dof({ focus: 6, aperture: 0.0014, maxblur: 0.007 });
  },

  camera(t, { dir, params }) {
    return handheld(keys([
      { t: 0, pos: dir.at(-0.9, -2.6, 0.9), look: dir.at(2, -8, 0.8), fov: params.fov, focus: 4 },
      { t: 1.7, pos: dir.at(-2.4, 0.2, 3.4), look: dir.at(2.4, -9, 0.4), fov: params.fov, focus: 9 },
      { t: 3.5, pos: dir.at(-5.2, 3.6, params.endHeight), look: [4, 1.2, -11.5], fov: params.fov + 2, focus: 15 },
    ], { ease: 'smooth' }), { amount: 0.012, roll: 0.25 })(t);
  },
};
