/**
 * S00 — pipeline test: slow orbit around the medieval base with a column of
 * critters on the path. Not part of the video.
 */

import { orbit, handheld } from '../cinema/rig.js';

export default {
  id: 's00_test_orbit',
  fixture: 'promo-pfaffenlautern',
  duration: 6,
  fps: 60,
  params: { radius: 9, height: 4.5, from: -30, to: 40, mood: 'golden' },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    const base = dir.base();
    look.shadowAround(base.center, 16);
    look.glow(0.3);
    await dir.preload({ critters: ['CLUBMAN', 'KNIGHT', 'SWORDMAN'] });
    dir.march({ iids: ['CLUBMAN', 'KNIGHT', 'SWORDMAN'], count: 8, spacing: 1.2, speed: 1.2 });
  },

  camera(t, { params, dir }) {
    const c = dir.base().center;
    return handheld(orbit({
      center: c, radius: params.radius, height: params.height,
      from: params.from, to: params.to, duration: 6, lookHeight: 0.8, fov: 38,
    }))(t);
  },
};
