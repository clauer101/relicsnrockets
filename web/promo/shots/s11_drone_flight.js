/**
 * S11 — FPV drone flight through the big base: low between the towers, around the dome, then steeply up.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's11_drone_flight',
  fixture: 'promo-late',
  duration: 7,
  fps: 60,
  doc: {
    title: 'Drohnenflug durch die große Base',
    chapter: 'Evolve through the Eras',
    camera: 'FPV: Start tief am Pfad, Slalom zwischen den Türmen auf die Kuppel zu, Rechtskurve um die Kuppel, steiler Aufstieg zur Gesamtansicht.',
    params: { mood: 'Lichtstimmung', fov: 'Brennweite', lowY: 'Flughöhe im Tiefflug', topY: 'Endhöhe', startStep: 'Pfadschritt, an dem der Flug beginnt' },
  },
  params: { mood: 'golden', fov: 62, lowY: 0.75, topY: 12, startStep: 28 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    look.shadowAround(dir.base().center, 20);
    look.glow(0.4, 0.8);
    look.dof({ focus: 5, aperture: 0.0012, maxblur: 0.006 });
    await dir.preload({ critters: ['SPECOPS', 'MOTORBIKE', 'SMALL_TANK'] });
    dir.march({ iids: ['SPECOPS', 'MOTORBIKE', 'SMALL_TANK'], count: 10, spacing: 1.4, speed: 1.0, lead: 6 });
  },

  camera(t, { dir, params }) {
    const p0 = dir.state.path;
    const at = (i, y, side = 0) => {
      const s = Math.min(p0.length - 1, Math.max(0, i));
      const a = dir.hex(p0[s].q, p0[s].r);
      const b = dir.hex(p0[Math.min(p0.length - 1, s + 1)].q, p0[Math.min(p0.length - 1, s + 1)].r);
      const dx = b[0] - a[0];
      const dz = b[2] - a[2];
      const n = Math.hypot(dx, dz) || 1;
      return [a[0] - (dz / n) * side, y, a[2] + (dx / n) * side];
    };
    const s = params.startStep;
    const c = dir.base().center;
    const pose = handheld(keys([
      { t: 0, pos: at(s, params.lowY, 0.1), look: at(s + 4, 0.9), fov: params.fov },
      { t: 1.6, pos: at(s + 5, params.lowY + 0.1, -0.12), look: at(s + 9, 1.0), fov: params.fov },
      { t: 3.2, pos: at(s + 10, params.lowY + 0.25, 0.12), look: at(s + 14, 1.2), fov: params.fov },
      { t: 4.6, pos: at(s + 13, 2.4, 0.2), look: [c[0], 1.5, c[2]], fov: params.fov - 10 },
      { t: 5.8, pos: [c[0] - 1.5, 5, c[2] + 8], look: [c[0], 1.2, c[2]], fov: 42 },
      { t: 7, pos: [c[0] + 1.5, params.topY, c[2] + 10], look: [c[0] - 0.5, 0, c[2] - 1], fov: 38 },
    ], { ease: 'smooth' }), { amount: 0.03, roll: 0.9, speed: 1.1 })(t);
    return { ...pose, focus: 'look' };
  },
};
