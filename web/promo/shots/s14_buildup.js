/**
 * S14 — build-up: four quick cuts of loaded weapons, one per beat (gatling, laser, radar, rockets).
 */

import { sequence, keys, handheld } from '../cinema/rig.js';

export default {
  id: 's14_buildup',
  fixture: 'promo-late',
  duration: 2.4,
  fps: 60,
  doc: {
    title: 'Aufbau: Türme laden',
    chapter: '(Aufbau)',
    camera: 'Vier Schnitte à 0,6 s: Gatling, Laser, Radar, Raketenwerfer — jeweils tiefe Nahaufnahme mit kleiner Fahrt, Türme feuern.',
    params: { mood: 'Lichtstimmung', cut: 'Länge eines Schnitts (s)', towers: 'Turmtypen der vier Schnitte (Kommaliste)', lifts: 'Anhebung der Kamera je Schnitt (Kommaliste), z. B. damit das Radar über dem Hügel bleibt', warmup: 'Kampf-Vorlauf', fov: 'Brennweite' },
  },
  params: { mood: 'storm', cut: 0.6, towers: 'GATLING_TOWER,LASER_TOWER,RADAR_TOWER,SNIPER_TOWER', lifts: '0,0,0.9,0.2', warmup: 17, fov: 38 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.55, 0.75);
    look.dof({ focus: 2.4, aperture: 0.0025, maxblur: 0.01 });
    const critters = ['SPECOPS', 'SMALL_TANK', 'MOTORBIKE', 'DRONE', 'HELI', 'SIEGE_TANK'];
    await dir.preload({ critters });
    await dir.startBattle({
      speedBoost: 5, damageBoost: 1.3, warmup: params.warmup, life: 48,
      waves: [{ iid: 'SPECOPS', count: 12, start: 0, gap: 0.5 }, { iid: 'MOTORBIKE', count: 8, start: 1, gap: 0.8 }, { iid: 'SMALL_TANK', count: 4, start: 0.5, gap: 2 }, { iid: 'DRONE', count: 8, start: 3, gap: 0.7 }, { iid: 'HELI', count: 4, start: 4, gap: 1.2 }, { iid: 'SIEGE_TANK', count: 3, start: 2, gap: 2.5 }],
    });
    look.bars(false);
    look.shadowAround(dir.base().center, 22);
  },

  camera(t, ctx) {
    const { dir, params } = ctx;
    const iids = params.towers.split(',');
    const lifts = String(params.lifts).split(',').map(Number);
    const parts = iids.map((iid, i) => {
      const key = dir.towers(iid)[0] || dir.towerNear(0.7);
      const [q, r] = key.split(',').map(Number);
      const p = dir.hex(q, r);
      // stand in the corridor, on the side of the tower that faces the path, and look up at the weapon
      let best = null;
      let bd = 1e9;
      for (const s of dir.state.path) {
        const c = dir.hex(s.q, s.r);
        const d = Math.hypot(c[0] - p[0], c[2] - p[2]);
        if (d < bd) { bd = d; best = c; }
      }
      const ux = (best[0] - p[0]) / (bd || 1);
      const uz = (best[2] - p[2]) / (bd || 1);
      const side = [-uz * 0.25, ux * 0.25];
      const at = (d, y, k) => [p[0] + ux * d + side[0] * k, y, p[2] + uz * d + side[1] * k];
      return [(i + 1) * params.cut, handheld(keys([
        { t: 0, pos: at(bd + 0.75, 0.7 + (lifts[i] || 0), -1), look: [p[0], 1.35 + (lifts[i] || 0) * 0.6, p[2]], fov: params.fov, focus: bd + 0.75 },
        { t: params.cut, pos: at(bd + 0.55, 0.95 + (lifts[i] || 0), 1), look: [p[0], 1.5 + (lifts[i] || 0) * 0.6, p[2]], fov: params.fov - 3, focus: bd + 0.55 },
      ], { ease: 'linear' }), { amount: 0.006, roll: 0.5 })];
    });
    return sequence(parts)(t, ctx);
  },
};
