/**
 * S01 — "Every empire begins with a single fire": ground-level macro of the stone-age camp fire,
 * slow push-in with shallow depth of field, then a rack focus onto the hut.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's01_fire_macro',
  fixture: 'promo-small',
  duration: 4,
  fps: 60,
  doc: {
    title: 'Feuer-Makro',
    chapter: '(Prolog)',
    camera: 'Bodenhöhe, langsame Fahrt auf das Lagerfeuer der Stone-Base, geringe Schärfentiefe; Fokus wandert vom Feuer zur Hütte.',
    params: {
      mood: 'Lichtstimmung (dawn, golden, …)',
      startDist: 'Abstand der Kamera vom Feuer am Anfang (Felder)',
      endDist: 'Abstand am Ende',
      height: 'Kamerahöhe über dem Boden',
      fov: 'Brennweite in Grad',
      aperture: 'Stärke der Unschärfe (größer = unschärfer)',
    },
  },
  params: { mood: 'dawn', startDist: 1.3, endDist: 0.8, height: 0.32, fov: 34, aperture: 0.004 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    const fire = dir.building('FIRE_PLACE').center;
    look.shadowAround(fire, 8);
    look.glow(0.55, 0.7);
    look.dof({ focus: params.startDist, aperture: params.aperture, maxblur: 0.012 });
  },

  camera(t, { dir, params, tall }) {
    const f = dir.building('FIRE_PLACE').center;
    const h = dir.building('MAIN_HOUSE').center;
    const a = 0.5; // approach angle (radians) around the fire
    const at = (d, y) => [f[0] + Math.sin(a) * d, f[1] + y, f[2] + Math.cos(a) * d];
    const d0 = params.startDist * (tall ? 1.2 : 1);
    const d1 = params.endDist * (tall ? 1.2 : 1);
    return handheld(keys([
      { t: 0, pos: at(d0, params.height), look: [f[0], f[1] + 0.35, f[2]], fov: params.fov, focus: d0 },
      { t: 2.4, pos: at((d0 + d1) / 2, params.height + 0.08), look: [f[0], f[1] + 0.4, f[2]], fov: params.fov, focus: (d0 + d1) / 2 },
      { t: 4, pos: at(d1, params.height + 0.15), look: [h[0], h[1] + 0.9, h[2]], fov: params.fov - 4, focus: Math.hypot(h[0] - f[0] + 0, h[2] - f[2]) + d1 },
    ], { ease: 'smooth' }), { amount: 0.006, roll: 0.2 })(t);
  },
};
