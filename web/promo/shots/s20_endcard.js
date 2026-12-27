/**
 * S20 — end card background: slow orbit around the future city at dusk, lake and mountains behind it, soft focus; the logo and the
 * URL are laid on top in the edit (titles/).
 */

import { orbit, handheld } from '../cinema/rig.js';

export default {
  id: 's20_endcard',
  fixture: 'promo-valley',
  duration: 6,
  fps: 60,
  doc: {
    title: 'Endkarte (Hintergrund)',
    chapter: '(Abspann)',
    camera: 'Sehr langsamer Orbit um die Future-Stadt in der Dämmerung, See und Berge dahinter, leichte Unschärfe; Logo und URL kommen im Schnitt darüber.',
    params: { mood: 'Lichtstimmung', radius: 'Orbit-Radius', height: 'Kamerahöhe', from: 'Startwinkel', to: 'Endwinkel', aperture: 'Unschärfe' },
  },
  params: { mood: 'dusk', radius: 17, height: 5.4, from: 238, to: 268, aperture: 0.002 },

  async setup({ look, dir, params }) {
    await dir.stage(-1);
    look.showLand();
    look.mood(params.mood, { fog: [45, 210], skyHorizon: 0x9a5a56, clouds: 1 });
    look.glow(0.7, 0.7);
    look.dof({ focus: params.radius, aperture: params.aperture, maxblur: 0.008 });
    look.shadowAround(dir.base().center, 24);
  },

  camera(t, { dir, params }) {
    const c = dir.base().center;
    return handheld(orbit({ center: c, radius: params.radius, height: params.height, from: params.from, to: params.to, duration: 6, lookHeight: 2.4, fov: 36, ease: 'smooth' }), { amount: 0.01 })(t);
  },
};
