/**
 * S17 — speed ramp: time drops to 0.15×, the camera hangs beside a siege tank while the missiles pass slowly,
 * then time snaps back to full speed.
 */

import { handheld } from '../cinema/rig.js';

const k = (x) => Math.max(0, Math.min(1, x));

export default {
  id: 's17_speed_ramp',
  fixture: 'promo-valley',
  duration: 4,
  fps: 60,
  doc: {
    title: 'Speed-Ramp',
    chapter: 'And in the End',
    camera: 'Die Kamera fährt einem Siege Tank tief neben dem Weg voraus und blickt zurück; die Zeit fällt in 0,4 s auf 0,15×, bleibt dort und springt zurück auf 1× (hartes Ausblenden der Zeitlupe).',
    params: { slow: 'Zeitlupe-Faktor', slowFrom: 'Start der Rampe (s)', slowTo: 'Ende der Zeitlupe (s)', ahead: 'Vorsprung der Kamera (Pfadfelder)', height: 'Kamerahöhe', fov: 'Brennweite', warmup: 'Kampf-Vorlauf', at: 'Pfadschritt des Panzers am Anfang des Shots', mood: 'Lichtstimmung' },
  },
  params: { slow: 0.15, slowFrom: 0.9, slowTo: 3.35, ahead: 2.1, height: 0.75, fov: 46, warmup: 6, at: 31, mood: 'storm' },

  async setup({ look, dir, params }) {
    await dir.stage(-1);
    look.showLand();
    look.mood(params.mood);
    look.glow(0.55, 0.75);
    look.dof({ focus: 3, aperture: 0.003, maxblur: 0.012 });
    const critters = ['SIEGE_TANK', 'SPECOPS', 'SMALL_TANK', 'DRONE', 'MECH_WARRIOR', 'MOTORBIKE'];
    await dir.preload({ critters });
    const speed = 1.8; // of the siege tank in path steps per second, with the speed boost
    await dir.startBattle({
      speedBoost: 4, damageBoost: 1.0, warmup: params.warmup, life: 48, healthFactor: 6, from: params.at - speed * params.warmup,
      waves: [{ iid: 'SIEGE_TANK', count: 1, healthFactor: 9999 }, { iid: 'SIEGE_TANK', count: 2, start: 1.5, gap: 1.5 }, { iid: 'SPECOPS', count: 8, start: 0.5, gap: 0.6 }, { iid: 'SMALL_TANK', count: 3, start: 0.8, gap: 1.5 }, { iid: 'DRONE', count: 6, start: 1, gap: 0.7 }, { iid: 'MECH_WARRIOR', count: 2, start: 1.5, gap: 2 }, { iid: 'MOTORBIKE', count: 5, start: 2, gap: 0.8 }],
    });
    look.bars(false);
    look.shadowAround(dir.along(dir.stepProgress(params.at + 1)), 26);
    this.hero = dir.battle.find('SIEGE_TANK');
    this.rail = dir.rail({ ahead: params.ahead });
  },

  update(t, dt, { dir, params }) {
    const down = k((t - params.slowFrom) / 0.4);
    const up = k((t - params.slowTo) / 0.12);
    dir.battle.slow(1 + (params.slow - 1) * down * (1 - up));
  },

  camera(t, { dir, params }) {
    const u = dir.battle.stepOf(this.hero);
    const [cam, aim] = [this.rail.at(u), this.rail.target(u)];
    return handheld(() => ({ pos: dir.at(cam[0], cam[1], params.height), look: dir.at(aim[0], aim[1], 0.55), fov: params.fov, focus: 'look' }), { amount: 0.008, roll: 0.3 })(t);
  },
};
