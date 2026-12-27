/**
 * S22 — NEW: the city gate. Knights march over the bridge toward the gate of the fortress, the camera follows them
 * through the doorway into the maze.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's22_city_gate',
  fixture: 'promo-fortress',
  duration: 3.5,
  fps: 60,
  doc: {
    title: 'Durch das Stadttor',
    chapter: 'Plan your Defense',
    camera: 'Stadttor frontal, Berge dahinter: Ritter ziehen über die Brücke auf das Tor zu (Anmarsch inszeniert), die Kamera folgt ihnen tief durch den Torbogen ins Labyrinth.',
    params: { mood: 'Lichtstimmung', fov: 'Brennweite', speed: 'Marschtempo (Pfadfelder/s)', lead: 'Pfadfelder des ersten Ritters vor (+) oder hinter (−) dem Tor am Anfang', count: 'Anzahl Ritter', eye: 'Kamerahöhe im Tor' },
  },
  params: { mood: 'golden', fov: 44, speed: 1.55, lead: 3.5, count: 9, eye: 0.85 },

  async setup({ look, dir, params }) {
    await dir.stage(1);
    look.showLand();
    look.mood(params.mood);
    look.glow(0.35, 0.82);
    look.dof({ focus: 6, aperture: 0.0014, maxblur: 0.008 });
    look.bars(false);
    const iids = ['KNIGHT', 'CRUSADER', 'KNIGHT'];
    await dir.preload({ critters: iids });
    await dir.settle();
    const a = await dir.approach({ iids, count: params.count, spacing: 0.8, speed: params.speed });
    a.column.lead = a.gateStep + params.lead;
    a.sync(0);
    look.shadowAround(dir.atGate(0), 18);
  },

  camera(t, { dir, params }) {
    const { eye, fov } = params;
    return handheld(keys([
      { t: 0, pos: dir.atGate(11.5, -1.7, 2.3), look: dir.atGate(0, 0.2, 1.5), fov, focus: 9 },
      { t: 1.5, pos: dir.atGate(6.4, -0.5, 1.5), look: dir.atGate(-1, 0, 1.25), fov, focus: 5 },
      { t: 2.6, pos: dir.atGate(2.2, 0, eye + 0.1), look: dir.atGate(-3, 0.1, 0.95), fov: fov + 4, focus: 3.5 },
      { t: 3.5, pos: dir.atGate(-0.9, 0, eye), look: dir.atGate(-4.2, 1.2, 0.8), fov: fov + 8, focus: 3 },
    ], { ease: 'linear' }), { amount: 0.014, roll: 0.35 })(t);
  },
};
