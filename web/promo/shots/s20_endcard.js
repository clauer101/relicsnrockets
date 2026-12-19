/**
 * S20 — end card background: slow orbit around the future base at dusk, deep depth of field; the logo and the
 * URL are laid on top in the edit (titles/).
 */

import { orbit, handheld } from '../cinema/rig.js';

export default {
  id: 's20_endcard',
  fixture: 'promo-late',
  duration: 6,
  fps: 60,
  doc: {
    title: 'Endkarte (Hintergrund)',
    chapter: '(Abspann)',
    camera: 'Sehr langsamer Orbit um die Future-Base in der Dämmerung, starke Unschärfe; Logo und URL kommen im Schnitt darüber.',
    params: { mood: 'Lichtstimmung', radius: 'Orbit-Radius', height: 'Kamerahöhe', from: 'Startwinkel', to: 'Endwinkel', aperture: 'Unschärfe' },
  },
  params: { mood: 'dusk', radius: 13, height: 4.5, from: 20, to: 60, aperture: 0.004 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.7, 0.7);
    look.dof({ focus: params.radius, aperture: params.aperture, maxblur: 0.014 });
    look.shadowAround(dir.base().center, 20);
  },

  camera(t, { dir, params }) {
    const c = dir.base().center;
    return handheld(orbit({ center: c, radius: params.radius, height: params.height, from: params.from, to: params.to, duration: 6, lookHeight: 1.6, fov: 36, ease: 'smooth' }), { amount: 0.01 })(t);
  },
};
