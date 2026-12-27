/**
 * S07 — "Plan your Defense": the mountain fortress from high up, its last towers are placed one after another
 * along the winding path.
 */

import { keys, handheld } from '../cinema/rig.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));

export default {
  id: 's07_plan_defense',
  fixture: 'promo-fortress',
  duration: 3.5,
  fps: 60,
  doc: {
    title: 'Verteidigung planen',
    chapter: 'Plan your Defense',
    camera: 'Zweite Karte: Bergfestung in hoher Schrägsicht, Kranfahrt über das gewundene Labyrinth mit der Bergkette dahinter; die fehlenden Türme erscheinen nacheinander im Takt.',
    params: { mood: 'Lichtstimmung', beat: 'Sekunden zwischen zwei Türmen', fov: 'Brennweite', height: 'Kamerahöhe' },
  },
  params: { mood: 'day', beat: 0.13, fov: 38, height: 8.5 },

  async setup({ look, dir, params }) {
    await dir.stage(1);
    look.showLand(60, { peaks: 3.4 });
    look.mood(params.mood);
    look.glow(0.25, 0.88);
    look.dof({ focus: 20, aperture: 0.0006, maxblur: 0.004 });
    await dir.settle();
    // from the gate inward
    const order = (k) => { const [x, , z] = dir.tower(k); return -z - x * 0.2; };
    this.towers = (await dir.newTowers(1)).sort((a, b) => order(a) - order(b));
    console.log(`[promo] s07 ${this.towers.length} towers`);
    look.shadowAround(dir.at(0, 3), 26);
  },

  update(t, dt, { dir, params }) {
    this.towers.forEach((key, i) => dir.pop(key, clamp01((t - 0.25 - i * params.beat) / 0.4)));
  },

  camera(t, { params }) {
    const y = params.height;
    return handheld(keys([
      { t: 0, pos: [-10, y - 1, 27.5], look: [-2, 1.6, 4], fov: params.fov, focus: 'look' },
      { t: 3.5, pos: [4, y + 1.2, 27], look: [0.5, 1.8, 2], fov: params.fov - 2, focus: 'look' },
    ], { ease: 'smooth' }), { amount: 0.015, roll: 0.15 })(t);
  },
};
