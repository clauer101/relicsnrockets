/**
 * S04 — time-lapse growth: eight snapshots of the same empire, stone → medieval. Every step towers and
 * buildings pop in; the camera spirals up from close to a bird's-eye view.
 */

import { orbit, handheld } from '../cinema/rig.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));

export default {
  id: 's04_growth_timelapse',
  fixture: 'promo-growth',
  duration: 5,
  fps: 60,
  doc: {
    title: 'Zeitraffer Wachstum',
    chapter: 'Build your Empire',
    camera: 'Spirale: von nah und niedrig zur Vogelperspektive, während das Reich in 8 Schritten (Stone bis Medieval) wächst.',
    params: {
      mood: 'Lichtstimmung', steps: 'Anzahl der Wachstumsstufen (max. 8)', hold: 'Anteil der Zeit, den der erste Zustand steht',
      radius: 'Orbit-Radius am Ende', height: 'Endhöhe', turn: 'Drehung in Grad',
    },
  },
  params: { mood: 'golden', steps: 8, hold: 0.06, radius: 14, height: 13, turn: 80 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.4, 0.8);
    look.dof({ focus: 9, aperture: 0.0012, maxblur: 0.006 });
    await dir.warmStages();
    this.diffs = [];
    for (let i = 0; i < params.steps; i++) this.diffs.push({ towers: await dir.newTowers(i), buildings: await dir.newBuildings(i) });
    await dir.stage(0);
    await dir.settle();
    this.shown = 0;
    this.switchedAt = 0;
    look.shadowAround(dir.mapCenter(), 20);
  },

  update(t, dt, { dir, params }) {
    const span = this.duration ?? 5;
    const u = clamp01((t / span - params.hold) / (1 - params.hold));
    const idx = Math.min(params.steps - 1, Math.floor(u * params.steps));
    if (idx !== this.shown) {
      dir.stage(idx);
      this.shown = idx;
      this.switchedAt = t;
    }
    const d = this.diffs[this.shown];
    const k = clamp01((t - this.switchedAt) / 0.45);
    d.towers.forEach((key, i) => { const v = clamp01(k * 1.4 - (i / Math.max(1, d.towers.length)) * 0.4); dir.pop(key, this.shown === 0 ? 1 : v); });
    d.buildings.forEach((iid, i) => dir.popBuilding(iid, this.shown === 0 ? 1 : clamp01(k * 1.3 - i * 0.05)));
  },

  camera(t, { dir, params }) {
    const c = dir.mapCenter();
    const pose = handheld(orbit({
      center: [c[0], 0, c[2]], radius: [params.radius * 0.55, params.radius], height: [2.4, params.height],
      from: -params.turn / 2, to: params.turn / 2, duration: 5, lookHeight: [0.8, 0], fov: 38, ease: 'smooth',
    }), { amount: 0.015, roll: 0.2 })(t);
    return { ...pose, focus: 'look' };
  },
};
