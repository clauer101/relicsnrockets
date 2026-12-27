/**
 * S05 — the first attackers: a column passes the palisade gate, then runs along the lake shore inside the empire.
 */

import { sequence, keys, handheld } from '../cinema/rig.js';

export default {
  id: 's05_path_run',
  fixture: 'promo-valley',
  duration: 4.5,
  cuts: [2],
  fps: 60,
  doc: {
    title: 'Durch das Palisadentor, am Ufer entlang',
    chapter: 'Plan your Defense',
    camera: 'Zwei Schnitte: (a) tief vor dem Palisadentor, die Kolonne zieht an der Kamera vorbei hinein (Anmarsch außerhalb des Tors inszeniert); (b) die Kamera läuft der Kolonne auf dem gewundenen Weg voraus und blickt zurück: seitlich der See, hinten Palisade, Terrassen und Berge.',
    params: { stage: 'Wachstums-Stand', mood: 'Lichtstimmung', fov: 'Brennweite', speed: 'Marschtempo (Pfadfelder/s)', drift: 'Tempo, mit dem die Kolonne zur Kamera aufschließt (Pfadfelder/s)', cut: 'Zeit des Schnitts (s)', shore: 'Pfadschritt (ab Tor), an dem die Uferfahrt beginnt', height: 'Kamerahöhe im Labyrinth', ahead: 'Vorsprung der Kamera vor der Kolonne (Pfadfelder)' },
  },
  params: { stage: 4, mood: 'dawn', fov: 40, speed: 1.25, cut: 2.0, shore: 6, height: 1.45, ahead: 2.5, drift: 0.6 },

  async setup({ look, dir, params }) {
    await dir.stage(params.stage);
    look.showLand();
    look.mood(params.mood);
    look.glow(0.35, 0.82);
    look.dof({ focus: 4.5, aperture: 0.0014, maxblur: 0.008 });
    look.bars(false);
    const iids = ['SLAVE', 'CLUBMAN', 'WARRIOR', 'SWORDMAN', 'BOWMAN', 'CHARIOT'];
    await dir.preload({ critters: iids });
    await dir.settle();
    const g = dir.cityGate();
    const way = [[14, 5], [10, 3.5], [6, 0.8], [3, 0]].map(([f, s]) => { const p = dir.atGate(f, s); return [p[0], p[2]]; });
    const a = await dir.approach({ iids, count: 34, spacing: 0.85, speed: params.speed, lead: 0 }, { points: way });
    a.column.lead = a.gateStep + params.shore - params.speed * params.cut;
    a.sync(0);
    look.shadowAround(g.pos, 20);
  },

  update(t, dt, { look, dir, params }) {
    if (t >= params.cut && !this.moved) { look.shadowAround(dir.at(-6, -4), 16); this.moved = true; }
  },

  camera(t, ctx) {
    const { dir, params } = ctx;
    const w = dir.outside;
    // ahead of the column on its way along the lake, looking back at it; the line is smoothed over the bends
    const soft = (u, y) => {
      const p = [-1.5, -1, -0.5, 0, 0.5, 1, 1.5].map((d) => w.along(u + d));
      return dir.at(p.reduce((n, q) => n + q[0], 0) / p.length, p.reduce((n, q) => n + q[2], 0) / p.length, y);
    };
    const ride = (tt) => {
      const head = w.gateStep + params.shore + params.speed * tt;
      return { pos: soft(head + params.ahead - tt * params.drift, params.height), look: soft(head - 1.2, 0.55), fov: params.fov + 4, focus: params.ahead * 1.73 };
    };
    const span = this.duration - params.cut;
    return sequence([
      [params.cut, handheld(keys([
        { t: 0, pos: dir.atGate(6.4, -1.9, 1.25), look: dir.atGate(0, 0, 0.95), fov: params.fov, focus: 6 },
        { t: params.cut, pos: dir.atGate(4.6, -1.5, 0.95), look: dir.atGate(0, 0.1, 0.9), fov: params.fov - 2, focus: 4.6 },
      ], { ease: 'smooth' }), { amount: 0.012, roll: 0.3 })],
      [params.cut + 9, handheld((tt) => ride(Math.min(tt, span)), { amount: 0.014, roll: 0.4 })],
    ])(t, ctx);
  },
};
