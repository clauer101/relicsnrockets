/**
 * S23 — NEW: the harbor. A glide over the water toward the Toll Harbor with its ships, the town behind it.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's23_harbor',
  fixture: 'promo-valley',
  duration: 2.6,
  fps: 60,
  doc: {
    title: 'Hafen',
    chapter: 'Research an extensive Tech Tree',
    camera: 'Flug dicht über das Wasser auf den Zollhafen zu, dahinter Markt, Türme und Stadtmauer.',
    params: { mood: 'Lichtstimmung', era: 'Ära (leer = Medieval wie die Karte)', fov: 'Brennweite', height: 'Flughöhe über dem Wasser' },
  },
  params: { mood: 'golden', era: '', fov: 40, height: 1.3 },

  async setup({ look, dir, params }) {
    await dir.stage(7);
    if (params.era) dir.setEra(params.era);
    look.showLand();
    look.mood(params.mood);
    look.glow(0.35, 0.82);
    look.dof({ focus: 7, aperture: 0.0012, maxblur: 0.007 });
    await dir.settle();
    look.shadowAround(dir.at(9, 0), 14);
  },

  camera(t, { params }) {
    const y = 0.3 + params.height;
    return handheld(keys([
      { t: 0, pos: [18, y + 0.5, -7.2], look: [10, 0.9, -0.6], fov: params.fov, focus: 'look' },
      { t: 2.6, pos: [14.2, y, -4.6], look: [9.4, 0.9, -0.2], fov: params.fov, focus: 'look' },
    ], { ease: 'linear' }), { amount: 0.015, roll: 0.3 })(t);
  },
};
