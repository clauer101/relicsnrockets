/**
 * S03 — "Build your Empire", close-ups: a new tower pops onto its hex (overshoot + dust ring), a second one
 * from another angle, then a building rises from the ground. Three hard cuts on the beat.
 */

import { sequence, keys, handheld, orbit } from '../cinema/rig.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));

export default {
  id: 's03_build_closeups',
  fixture: 'promo-growth',
  duration: 6,
  fps: 60,
  doc: {
    title: 'Bau-Nahaufnahmen',
    chapter: 'Build your Empire',
    camera: 'Drei Schnitte: (a) tiefer Kreis um den ersten neuen Turm, der auf das Feld „fällt“; (b) zweiter Turm, Fahrt von unten nach oben; (c) ein Gebäude wächst aus dem Boden, Kamera hebt sich.',
    params: {
      stage: 'Wachstums-Stand (0–7) für den fertigen Zustand', mood: 'Lichtstimmung', fov: 'Brennweite',
      cut1: 'Zeit des ersten Schnitts (s)', cut2: 'Zeit des zweiten Schnitts (s)',
      pop1: 'Zeitpunkt, an dem Turm 1 erscheint (s)', pop2: 'Zeitpunkt Turm 2', pop3: 'Zeitpunkt Gebäude',
    },
  },
  params: { stage: 2, mood: 'golden', fov: 34, cut1: 2.1, cut2: 4.0, pop1: 0.5, pop2: 2.4, pop3: 4.3 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.4, 0.8);
    look.dof({ focus: 3, aperture: 0.0025, maxblur: 0.01 });
    await dir.warmStages();
    await dir.stage(params.stage);
    await dir.settle();
    this.towers = await dir.newTowers(params.stage);
    this.buildings = await dir.newBuildings(params.stage);
    look.shadowAround(dir.mapCenter(), 16);
  },

  update(t, dt, { dir, params }) {
    const [a, b, ...rest] = this.towers;
    const grow = (key, t0) => {
      if (!key) return;
      const u = clamp01((t - t0) / 0.7);
      dir.pop(key, u);
      dir.dust(key, clamp01((t - t0 - 0.35) / 1.0));
    };
    grow(a, params.pop1);
    grow(b, params.pop2);
    rest.forEach((k) => grow(k, params.pop3 - 0.3));
    this.buildings.forEach((iid, i) => dir.popBuilding(iid, clamp01((t - params.pop3 - i * 0.15) / 1.3)));
  },

  camera(t, ctx) {
    const { dir, params } = ctx;
    const p = (key, y = 0) => { const [q, r] = key.split(',').map(Number); return dir.hex(q, r, y); };
    const t1 = this.towers[0] ? p(this.towers[0]) : dir.mapCenter();
    const t2 = this.towers[1] ? p(this.towers[1]) : t1;
    const bi = this.buildings[0] && dir.building(this.buildings[0]);
    const b = bi ? bi.center : t1;
    return sequence([
      [params.cut1, handheld(orbit({ center: t1, radius: [3.4, 2.4], height: [0.9, 1.5], from: 200, to: 250, duration: params.cut1, lookHeight: 0.55, fov: params.fov }), { amount: 0.01 })],
      [params.cut2, handheld(keys([
        { t: 0, pos: [t2[0] + 1.6, 0.35, t2[2] + 2.4], look: [t2[0], 0.45, t2[2]], fov: params.fov, focus: 3 },
        { t: params.cut2 - params.cut1, pos: [t2[0] + 1.9, 1.8, t2[2] + 2.6], look: [t2[0], 0.7, t2[2]], fov: params.fov, focus: 3.4 },
      ], { ease: 'smooth' }), { amount: 0.01 })],
      [params.cut2 + 5, handheld(keys([
        { t: 0, pos: [b[0] - 2.2, 0.5, b[2] + 3.2], look: [b[0], 0.5, b[2]], fov: params.fov, focus: 3.9 },
        { t: 2, pos: [b[0] - 2.6, 2.4, b[2] + 4.2], look: [b[0], 0.6, b[2]], fov: params.fov + 4, focus: 5 },
      ], { ease: 'smooth' }), { amount: 0.01 })],
    ])(t, ctx);
  },
};
