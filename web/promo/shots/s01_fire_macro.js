/**
 * S01 — "Every empire begins with a single fire": ground-level macro of the stone-age camp fire,
 * slow push-in in front of a slightly soft landscape, then the focus reaches out to the lake and the mountains.
 * The camp itself (fire, hut, palisade) stays sharp all the time.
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
    camera: 'Bodenhöhe, langsame Fahrt auf das Lagerfeuer, die Landschaft dahinter leicht weich; die Kamera hebt sich über die Flammen und die Schärfe reicht dann bis zu See und Bergen im Morgenlicht. Das Lager selbst bleibt durchgehend scharf.',
    params: {
      mood: 'Lichtstimmung (dawn, golden, …)',
      startDist: 'Abstand der Kamera vom Feuer am Anfang (Felder)',
      endDist: 'Abstand am Ende',
      height: 'Kamerahöhe über dem Boden am Anfang',
      endHeight: 'Kamerahöhe am Ende',
      angle: 'Blickrichtung am Feuer vorbei (Grad, 0 = genau nach Norden)',
      fov: 'Brennweite in Grad',
      aperture: 'Stärke der Unschärfe im Hintergrund (größer = unschärfer)',
      sharp: 'Tiefe des scharfen Bereichs hinter dem Feuer (Vielfaches der Schärfeentfernung)',
      front: 'Anteil der Unschärfe vor dem Feuer (0 = scharf, 1 = wie im Hintergrund)',
    },
  },
  params: { mood: 'dawn', startDist: 1.5, endDist: 1.9, height: 0.3, endHeight: 1.15, angle: -12, fov: 36, aperture: 0.0012, sharp: 3, front: 0 },

  async setup({ look, dir, params }) {
    look.showLand();
    look.mood(params.mood);
    look.shadowAround(dir.building('FIRE_PLACE').center, 10);
    look.glow(0.5, 0.75);
    look.dof({ focus: params.startDist, aperture: params.aperture, maxblur: 0.005, sharp: params.sharp, front: params.front });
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
      { t: 4, pos: at(params.endDist, params.endHeight), look: ahead(8, 0.35), fov: params.fov + 4, focus: 45 },
    ], { ease: 'smooth' }), { amount: 0.006, roll: 0.2 })(t);
  },
};
