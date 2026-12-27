/**
 * S14 — build-up: four quick cuts of loaded weapons, one per beat (shock coils, laser, radar, rockets).
 */

import { sequence, keys, handheld } from '../cinema/rig.js';

/** Distance of the camera from the tower. */
const DIST = 2.5;

export default {
  id: 's14_buildup',
  fixture: 'promo-valley',
  duration: 2.4,
  cuts: [0.6, 1.2, 1.8],
  fps: 60,
  doc: {
    title: 'Aufbau: Türme laden',
    chapter: '(Aufbau)',
    camera: 'Vier Schnitte à 0,6 s: Blitzspulen, Laser, Radar, Raketenwerfer — jeweils tiefe Nahaufnahme mit kleiner Fahrt, Türme feuern.',
    params: { mood: 'Lichtstimmung', cut: 'Länge eines Schnitts (s)', towers: 'Turmtypen der vier Schnitte (Kommaliste)', lifts: 'Anhebung der Kamera je Schnitt (Kommaliste), z. B. damit das Radar über dem Hügel bleibt', warmup: 'Kampf-Vorlauf', from: 'Pfadschritt, an dem die Critter starten', fov: 'Brennweite' },
  },
  params: { mood: 'storm', cut: 0.6, towers: 'PARALYZNG_TOWER,LASER_TOWER,RADAR_TOWER,ROCKET_TOWER', lifts: '0,0,0.4,-0.2', warmup: 9, from: 30, fov: 38 },

  async setup({ look, dir, params }) {
    await dir.stage(-1);
    look.showLand();
    look.mood(params.mood);
    look.glow(0.55, 0.75);
    look.dof({ focus: 2.4, aperture: 0.0025, maxblur: 0.01 });
    const critters = ['SPECOPS', 'SMALL_TANK', 'MOTORBIKE', 'DRONE', 'HELI', 'SIEGE_TANK'];
    await dir.preload({ critters });
    await dir.startBattle({
      speedBoost: 5, damageBoost: 1.3, warmup: params.warmup, life: 48, from: params.from, healthFactor: 3,
      waves: [{ iid: 'SPECOPS', count: 12, start: 0, gap: 0.5 }, { iid: 'MOTORBIKE', count: 8, start: 1, gap: 0.8 }, { iid: 'SMALL_TANK', count: 4, start: 0.5, gap: 2 }, { iid: 'DRONE', count: 8, start: 3, gap: 0.7 }, { iid: 'HELI', count: 4, start: 4, gap: 1.2 }, { iid: 'SIEGE_TANK', count: 3, start: 2, gap: 2.5 }],
    });
    look.bars(false);
    look.shadowAround(dir.at(-1, 2), 28);
  },

  /**
   * Tower of this kind and camera spot beside it with the freest view: nothing on the line of sight, no other
   * tower at the camera, inside the wall, and off the road, so no critter walks through the picture's foreground.
   */
  spot(dir, iid) {
    const flat = ([x, , z]) => [x, z];
    const lane = dir.state.path.map((s) => flat(dir.hex(s.q, s.r)));
    const things = Object.entries(dir.tiles).filter(([, v]) => typeof v === 'object' || !['empty', 'spawnpoint'].includes(v)).map(([k]) => [k, flat(dir.tower(k))]);
    const gap = (a, b, p) => { // distance of p from the line a-b
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
      const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
      return Math.hypot(a[0] + dx * u - p[0], a[1] + dz * u - p[1]);
    };
    const ground = Object.keys(dir.tiles).map((k) => flat(dir.tower(k)));
    // the city wall stands on the outer edges of the empire
    const wall = Object.keys(dir.tiles).flatMap((k) => {
      const [q, r] = k.split(',').map(Number);
      return [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]].filter(([a, b]) => !(`${q + a},${r + b}` in dir.tiles)).map(([a, b]) => flat(dir.hex(q + a / 2, r + b / 2)));
    });
    let best = null;
    for (const key of dir.towers(iid)) {
      const p = flat(dir.tower(key));
      const others = [...things.filter(([k]) => k !== key).map(([, q]) => q), ...wall];
      for (let a = 0; a < 360; a += 10) {
        const out = [Math.sin((a * Math.PI) / 180), Math.cos((a * Math.PI) / 180)];
        const cam = [p[0] + out[0] * DIST, p[1] + out[1] * DIST];
        if (!ground.some((q) => Math.hypot(q[0] - cam[0], q[1] - cam[1]) < 0.75)) continue;
        const road = Math.min(...lane.slice(1).map((q, i) => gap(lane[i], q, cam)));
        const free = Math.min(...others.map((q) => gap(cam, p, q)), road + 0.1);
        if (!best || free > best.free) best = { key, out, free };
      }
    }
    if (!best) throw new Error(`no ${iid} on this map`);
    return best;
  },

  camera(t, ctx) {
    const { dir, params } = ctx;
    const lifts = String(params.lifts).split(',').map(Number);
    this.spots ??= params.towers.split(',').map((iid) => this.spot(dir, iid));
    const parts = this.spots.map(({ key, out: [ux, uz] }, i) => {
      const p = dir.tower(key);
      const at = (d, y, k) => [p[0] + ux * d - uz * 0.25 * k, p[1] - 0.3 + y, p[2] + uz * d + ux * 0.25 * k];
      const lift = lifts[i] || 0;
      return [(i + 1) * params.cut, handheld(keys([
        { t: 0, pos: at(DIST, 0.7 + lift, -1), look: [p[0], p[1] + 1.05 + lift * 0.6, p[2]], fov: params.fov, focus: DIST },
        { t: params.cut, pos: at(DIST - 0.2, 0.95 + lift, 1), look: [p[0], p[1] + 1.2 + lift * 0.6, p[2]], fov: params.fov - 3, focus: DIST - 0.2 },
      ], { ease: 'linear' }), { amount: 0.006, roll: 0.5 })];
    });
    return sequence(parts)(t, ctx);
  },
};
