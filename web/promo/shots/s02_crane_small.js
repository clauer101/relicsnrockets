/**
 * S02 — crane move: from the camp up and over the palisade; the tiny map with its short path appears.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's02_crane_small',
  fixture: 'promo-small',
  duration: 3.5,
  fps: 60,
  doc: {
    title: 'Kranfahrt über die kleine Base',
    chapter: '(Prolog)',
    camera: 'Aus der Base steigt die Kamera in einem Bogen auf und zeigt die winzige Karte mit Pfad, Türmen und dem kleinen Lager.',
    params: { mood: 'Lichtstimmung', endHeight: 'Endhöhe der Kamera', fov: 'Brennweite in Grad' },
  },
  params: { mood: 'dawn', endHeight: 9, fov: 36 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    const c = dir.base().center;
    look.shadowAround(c, 14);
    look.glow(0.45, 0.75);
    look.dof({ focus: 6, aperture: 0.0016, maxblur: 0.008 });
  },

  camera(t, { dir, params }) {
    const f = dir.building('FIRE_PLACE').center;
    const b = dir.base().center;
    const mid = [(f[0] + b[0]) / 2, 0, (f[2] + b[2]) / 2];
    return handheld(keys([
      { t: 0, pos: [f[0] - 0.2, 0.5, f[2] + 1.9], look: [f[0] - 0.3, 0.55, f[2] - 0.6], fov: params.fov, focus: 2.5 },
      { t: 1.7, pos: [f[0] - 1.2, 2.6, f[2] + 5.5], look: [mid[0], 0.3, mid[2]], fov: params.fov, focus: 7 },
      { t: 3.5, pos: [mid[0] - 2, params.endHeight, mid[2] + 11], look: [mid[0], 0, mid[2] - 0.3], fov: params.fov, focus: 14 },
    ], { ease: 'smooth' }), { amount: 0.012, roll: 0.25 })(t);
  },
};
