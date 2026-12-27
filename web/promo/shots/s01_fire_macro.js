/**
 * S01 — "Every empire begins with a single fire": ground-level macro of the stone-age camp fire,
 * slow push-in with shallow depth of field, then a rack focus onto the lake and the mountains behind the camp.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's01_fire_macro',
  fixture: 'promo-valley',
  duration: 4,
  fps: 60,
  doc: {
    title: 'Feuer-Makro',
    chapter: '(Prolog)',
    camera: 'Bodenhöhe, langsame Fahrt auf das Lagerfeuer, geringe Schärfentiefe; die Kamera hebt sich über die Flammen und die Schärfe wandert auf Hütte, See und Berge im Morgenlicht.',
    params: {
      mood: 'Lichtstimmung (dawn, golden, …)',
      startDist: 'Abstand der Kamera vom Feuer am Anfang (Felder)',
      endDist: 'Abstand am Ende',
      height: 'Kamerahöhe über dem Boden am Anfang',
      endHeight: 'Kamerahöhe am Ende',
      angle: 'Blickrichtung am Feuer vorbei (Grad, 0 = genau nach Norden)',
      fov: 'Brennweite in Grad',
      aperture: 'Stärke der Unschärfe (größer = unschärfer)',
    },
  },
  params: { mood: 'dawn', startDist: 1.5, endDist: 1.9, height: 0.3, endHeight: 1.15, angle: -12, fov: 36, aperture: 0.0035 },

  async setup({ look, dir, params }) {
    look.showLand();
    look.mood(params.mood);
    look.shadowAround(dir.building('FIRE_PLACE').center, 10);
    look.glow(0.5, 0.75);
    look.dof({ focus: params.startDist, aperture: params.aperture, maxblur: 0.012 });
  },

  camera(t, { dir, params, tall }) {
    const f = dir.building('FIRE_PLACE').center;
    const a = (params.angle * Math.PI) / 180;
    const wide = tall ? 1.2 : 1;
    const at = (d, y) => [f[0] + Math.sin(a) * d * wide, f[1] + y, f[2] + Math.cos(a) * d * wide];
    const ahead = (d, y) => [f[0] - Math.sin(a) * d, f[1] + y, f[2] - Math.cos(a) * d];
    return handheld(keys([
      { t: 0, pos: at(params.startDist, params.height), look: ahead(0.2, 0.34), fov: params.fov, focus: params.startDist },
      { t: 2.0, pos: at(params.startDist * 0.85, params.height + 0.12), look: ahead(0.3, 0.42), fov: params.fov, focus: params.startDist * 0.9 },
      { t: 4, pos: at(params.endDist, params.endHeight), look: ahead(8, 0.35), fov: params.fov + 4, focus: 12 },
    ], { ease: 'smooth' }), { amount: 0.006, roll: 0.2 })(t);
  },
};
