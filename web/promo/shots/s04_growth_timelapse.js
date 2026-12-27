/**
 * S04 — time-lapse growth: eight snapshots of the same empire, stone → medieval. Every step towers and
 * buildings pop in, the wall and its gate move outward; the camera spirals up from close to a bird's-eye view.
 */

import * as THREE from 'three';
import { EASE, handheld } from '../cinema/rig.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const lerp = (a, b, u) => a + (b - a) * u;

export default {
  id: 's04_growth_timelapse',
  fixture: 'promo-valley',
  duration: 5,
  cuts: [2.07],
  fps: 60,
  doc: {
    title: 'Zeitraffer Wachstum',
    chapter: 'Build your Empire',
    camera: 'Spirale: von nah und niedrig zur Vogelperspektive, während das Reich in 8 Schritten (Stone bis Medieval) am See wächst. Erdwall, Palisade und Stadtmauer lösen sich ab, das Tor wandert mit nach außen.',
    params: {
      mood: 'Lichtstimmung', steps: 'Anzahl der Wachstumsstufen (max. 8)', hold: 'Anteil der Zeit, den der erste Zustand steht',
      radius0: 'Abstand am Anfang', radius: 'Abstand am Ende', height0: 'Anfangshöhe', height: 'Endhöhe', from: 'Blickwinkel am Anfang (Grad)', to: 'Blickwinkel am Ende',
    },
  },
  params: { mood: 'golden', steps: 8, hold: 0.06, radius0: 9, radius: 27, height0: 3.6, height: 14.5, from: -62, to: -14 },

  async setup({ look, dir, params }) {
    look.showLand();
    look.mood(params.mood);
    look.glow(0.35, 0.82);
    look.dof({ focus: 12, aperture: 0.0008, maxblur: 0.004 });
    await dir.warmStages(0, params.steps - 1);
    this.diffs = [];
    for (let i = 0; i < params.steps; i++) this.diffs.push({ towers: await dir.newTowers(i), buildings: await dir.newBuildings(i) });
    await dir.stage(0);
    await dir.settle();
    this.shown = 0;
    this.switchedAt = 0;
    look.shadowAround(dir.at(0, -1), 26);
  },

  async update(t, dt, { dir, params }) {
    const u = clamp01((t / this.duration - params.hold) / (1 - params.hold));
    const idx = Math.min(params.steps - 1, Math.floor(u * params.steps));
    if (idx !== this.shown) {
      this.shown = idx;
      this.switchedAt = t;
      await dir.stage(idx);
    }
    const d = this.diffs[this.shown];
    const k = clamp01((t - this.switchedAt) / 0.45);
    d.towers.forEach((key, i) => { const v = clamp01(k * 1.4 - (i / Math.max(1, d.towers.length)) * 0.4); dir.pop(key, this.shown === 0 ? 1 : v); });
    d.buildings.forEach((iid, i) => dir.popBuilding(iid, this.shown === 0 ? 1 : clamp01(k * 1.3 - i * 0.05)));
  },

  camera(t, { params }) {
    const u = EASE.smooth(clamp01(t / this.duration));
    const angle = THREE.MathUtils.degToRad(lerp(params.from, params.to, u));
    const c = [lerp(1.5, -1, u), lerp(0.8, 1.2, u), lerp(-7, 1.5, u)];
    const radius = lerp(params.radius0, params.radius, u);
    return handheld(() => ({
      pos: [c[0] + Math.sin(angle) * radius, lerp(params.height0, params.height, u), c[2] + Math.cos(angle) * radius],
      look: c, fov: 40, focus: 'look',
    }), { amount: 0.015, roll: 0.2 })(t);
  },
};
