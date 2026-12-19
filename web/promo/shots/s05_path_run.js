/**
 * S05 — low tracking shot along the path: the first critters run past the camera between the towers.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's05_path_run',
  fixture: 'promo-growth',
  duration: 4.5,
  fps: 60,
  doc: {
    title: 'Begleitfahrt am Pfad',
    chapter: 'Plan your Defense',
    camera: 'Tief neben dem Pfad, die Kamera fährt mit der Kolonne mit, überholt sie und lässt sie vorbeiziehen; Türme im Vordergrund.',
    params: { stage: 'Wachstums-Stand', mood: 'Lichtstimmung', fov: 'Brennweite', speed: 'Marschtempo (Pfadfelder/s)', side: 'seitlicher Abstand der Kamera vom Pfad', height: 'Kamerahöhe', startStep: 'Pfadschritt am Anfang' },
  },
  params: { stage: 3, mood: 'dawn', fov: 40, speed: 1.1, side: 0.15, height: 0.5, startStep: 4 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.35, 0.8);
    look.dof({ focus: 4.5, aperture: 0.0018, maxblur: 0.01 });
    look.bars(false);
    await dir.warmStages();
    await dir.stage(params.stage);
    const iids = ['SLAVE', 'CLUBMAN', 'WARRIOR', 'SWORDMAN', 'BOWMAN', 'CHARIOT'];
    await dir.preload({ critters: iids });
    await dir.settle();
    dir.march({ iids, count: 9, spacing: 0.85, speed: params.speed, lead: params.startStep + 3.5 });
    look.shadowAround(dir.mapCenter(), 20);
  },

  camera(t, { dir, params }) {
    const s0 = params.startStep;
    const stepAt = (st) => dir.along(dir.stepProgress(st));
    const pt = (st, side, y) => {
      const a = stepAt(st);
      const b = stepAt(st + 0.5);
      const dx = b[0] - a[0];
      const dz = b[2] - a[2];
      const n = Math.hypot(dx, dz) || 1;
      return [a[0] - (dz / n) * side, y, a[2] + (dx / n) * side];
    };
    // the camera runs ahead of the column along the path (a little slower) and looks back at it
    const cam = (tt) => s0 + 8 + params.speed * tt * 0.92;
    const lookAtCol = (tt) => s0 + 3.5 + params.speed * tt * 1.0;
    return handheld(keys([
      { t: 0, pos: pt(cam(0), params.side, params.height), look: pt(lookAtCol(0), 0, 0.5), fov: params.fov, focus: 3.5 },
      { t: 2.2, pos: pt(cam(2.2), params.side, params.height + 0.1), look: pt(lookAtCol(2.2), 0, 0.55), fov: params.fov - 3, focus: 3 },
      { t: 4.5, pos: pt(cam(4.5), params.side, params.height + 0.3), look: pt(lookAtCol(4.5), 0, 0.6), fov: params.fov, focus: 3 },
    ], { ease: 'smooth' }), { amount: 0.014, roll: 0.4 })(t);
  },
};
