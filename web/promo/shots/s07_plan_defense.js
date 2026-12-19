/**
 * S07 — "Plan your Defense": high oblique view, the medieval towers are placed one after another along the path.
 */

import { keys, handheld } from '../cinema/rig.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));

export default {
  id: 's07_plan_defense',
  fixture: 'promo-growth',
  duration: 3.5,
  fps: 60,
  doc: {
    title: 'Verteidigung planen',
    chapter: 'Plan your Defense',
    camera: 'Hohe Schrägsicht, langsame Kranfahrt über den Pfad; die neuen Türme der letzten Wachstumsstufe erscheinen nacheinander im Takt.',
    params: { mood: 'Lichtstimmung', stage: 'Wachstums-Stand', beat: 'Sekunden zwischen zwei Türmen', fov: 'Brennweite' },
  },
  params: { mood: 'day', stage: 7, beat: 0.12, fov: 36 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.3, 0.85);
    look.dof({ focus: 12, aperture: 0.001, maxblur: 0.005 });
    await dir.warmStages();
    await dir.stage(params.stage);
    await dir.settle();
    this.towers = await dir.newTowers(params.stage);
    look.shadowAround(dir.mapCenter(), 22);
  },

  update(t, dt, { dir, params }) {
    this.towers.forEach((key, i) => dir.pop(key, clamp01((t - 0.3 - i * params.beat) / 0.45)));
  },

  camera(t, { dir, params }) {
    const c = dir.mapCenter();
    return handheld(keys([
      { t: 0, pos: [c[0] - 5, 8.5, c[2] + 11], look: [c[0] - 1, 0, c[2]], fov: params.fov },
      { t: 3.5, pos: [c[0] + 2, 11, c[2] + 9.5], look: [c[0] + 0.5, 0, c[2] - 0.5], fov: params.fov - 3 },
    ], { ease: 'smooth' }), { amount: 0.015, roll: 0.15 })(t);
  },
};
