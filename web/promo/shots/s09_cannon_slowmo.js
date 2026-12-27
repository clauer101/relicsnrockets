/**
 * S09 — projectile moment: the camera runs ahead of a knight while the towers fire at the column in slow motion.
 * (The game's own shot sprites fly the whole arc; the battle clock runs at a fraction of real time.)
 */

import { handheld } from '../cinema/rig.js';

export default {
  id: 's09_cannon_slowmo',
  fixture: 'promo-fortress',
  duration: 4,
  fps: 60,
  doc: {
    title: 'Ritter unter Beschuss, Zeitlupe',
    chapter: 'Evolve through the Eras',
    camera: 'Tief neben dem Weg: Die Kamera fährt einem Ritter voraus und blickt zurück, Türme schießen, Zeitlupe (Kampf-Uhr 0,25×) bis zum Treffer. Berge und Labyrinth im Hintergrund.',
    params: { mood: 'Lichtstimmung', fov: 'Brennweite', slow: 'Zeitlupe-Faktor (1 = normal)', slowFrom: 'Beginn der Zeitlupe (s)', slowTo: 'Ende der Zeitlupe (s)', warmup: 'Kampf-Vorlauf (s)', at: 'Pfadschritt des Ritters am Anfang des Shots', ahead: 'Vorsprung der Kamera (Pfadfelder)', height: 'Kamerahöhe' },
  },
  params: { mood: 'dusk', fov: 40, slow: 0.22, slowFrom: 0.8, slowTo: 3.2, warmup: 5, at: 71.4, ahead: 1.8, height: 0.75 },

  async setup({ look, dir, params }) {
    await dir.stage(1);
    await dir.settle();
    look.showLand();
    look.mood(params.mood);
    look.glow(0.5, 0.75);
    look.dof({ focus: 3, aperture: 0.003, maxblur: 0.012 });
    const critters = ['KNIGHT', 'CRUSADER', 'SAMURAI'];
    await dir.preload({ critters });
    const speed = 1.2; // of the knight in path steps per second, with the speed boost
    await dir.startBattle({
      speedBoost: 3, damageBoost: 1.2, warmup: params.warmup, life: 48, healthFactor: 4, from: params.at - speed * params.warmup,
      waves: [{ iid: 'KNIGHT', count: 1, healthFactor: 9999 }, { iid: 'KNIGHT', count: 5, start: 1.4, gap: 1.4 }, { iid: 'CRUSADER', count: 4, start: 0.7, gap: 1.4 }, { iid: 'SAMURAI', count: 3, start: 1.2, gap: 1.8 }],
    });
    look.bars(false);
    look.shadowAround(dir.along(dir.stepProgress(params.at)), 22);
    this.hero = dir.battle.find('KNIGHT');
    this.rail = dir.rail({ ahead: params.ahead });
  },

  update(t, dt, { dir, params }) {
    const sim = dir.battle;
    // slow motion ramps in and out
    const k = (x) => Math.max(0, Math.min(1, x));
    const into = k((t - params.slowFrom) / 0.5);
    const out = k((t - params.slowTo) / 0.6);
    sim.slow(1 + (params.slow - 1) * into * (1 - out));
  },

  camera(t, { dir, params }) {
    const u = dir.battle.stepOf(this.hero);
    const [cam, aim] = [this.rail.at(u), this.rail.target(u)];
    return handheld(() => ({ pos: dir.at(cam[0], cam[1], params.height), look: dir.at(aim[0], aim[1], 0.5), fov: params.fov, focus: 'look' }), { amount: 0.01 })(t);
  },
};
