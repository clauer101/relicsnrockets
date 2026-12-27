/**
 * S03 — "Build your Empire", close-ups: a new tower pops onto its hex (overshoot + dust ring), then a building
 * rises from the ground. Two hard cuts on the beat.
 */

import { sequence, keys, handheld, orbit } from '../cinema/rig.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));

export default {
  id: 's03_build_closeups',
  fixture: 'promo-valley',
  duration: 3.2,
  cuts: [1],
  fps: 60,
  doc: {
    title: 'Bau-Nahaufnahmen',
    chapter: 'Build your Empire',
    camera: 'Zwei Schnitte: (a) tiefer Kreis um einen neuen Turm, der auf sein Feld „fällt“; (b) ein Gebäude wächst aus dem Boden, die Kamera hebt sich.',
    params: {
      stage: 'Wachstums-Stand (0–7) für den fertigen Zustand', mood: 'Lichtstimmung', fov: 'Brennweite',
      cut1: 'Zeit des Schnitts (s)', pop1: 'Zeitpunkt, an dem der Turm erscheint (s)', pop2: 'Zeitpunkt Gebäude',
      tower: 'Feld des Turms („q,r“, leer = der östlichste neue)', building: 'Gebäude (leer = das erste neue)',
    },
  },
  params: { stage: 2, mood: 'golden', fov: 36, cut1: 1.0, pop1: 0.12, pop2: 1.1, tower: '', building: '' },

  async setup({ look, dir, params }) {
    await dir.stage(params.stage);
    look.showLand();
    look.mood(params.mood);
    look.glow(0.4, 0.8);
    look.dof({ focus: 3, aperture: 0.002, maxblur: 0.009 });
    await dir.settle();
    const towers = await dir.newTowers(params.stage);
    const x = (k) => dir.tower(k)[0];
    this.tower = params.tower || towers.reduce((a, b) => (x(b) > x(a) ? b : a));
    this.towers = [this.tower, ...towers.filter((k) => k !== this.tower)];
    this.buildings = await dir.newBuildings(params.stage);
    this.building = params.building || this.buildings[0];
    console.log(`[promo] s03 tower ${this.tower} of ${towers.length}, building ${this.building} of ${this.buildings}`);
    look.shadowAround(dir.mapCenter(), 18);
  },

  update(t, dt, { dir, params }) {
    const grow = (key, t0) => {
      dir.pop(key, clamp01((t - t0) / 0.6));
      dir.dust(key, clamp01((t - t0 - 0.3) / 0.9));
    };
    this.towers.forEach((k, i) => grow(k, i ? params.pop2 + 0.1 * i : params.pop1));
    this.buildings.forEach((iid) => dir.popBuilding(iid, clamp01((t - params.pop2 - (iid === this.building ? 0 : 0.4)) / 0.9)));
  },

  camera(t, ctx) {
    const { dir, params } = ctx;
    const a = dir.tower(this.tower);
    const b = dir.building(this.building).center;
    return sequence([
      [params.cut1, handheld(orbit({ center: a, radius: [3.6, 2.9], height: [0.9, 1.3], from: 285, to: 262, duration: params.cut1 + 0.4, lookHeight: 0.6, fov: params.fov }), { amount: 0.01 })],
      [params.cut1 + 9, handheld(keys([
        { t: 0, pos: [b[0] - 0.8, b[1] + 1.9, b[2] + 3.0], look: [b[0], b[1] + 0.55, b[2]], fov: params.fov, focus: 3.5 },
        { t: 2.2, pos: [b[0] - 1.7, b[1] + 2.3, b[2] + 3.9], look: [b[0] + 0.2, b[1] + 0.8, b[2]], fov: params.fov + 4, focus: 5 },
      ], { ease: 'smooth' }), { amount: 0.01 })],
    ])(t, ctx);
  },
};
