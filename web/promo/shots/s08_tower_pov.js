/**
 * S08 — tower POV: the camera sits behind a tower on the path and watches the knights come; every shot
 * flies past. The towers fire (choreographed battle).
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's08_tower_pov',
  fixture: 'promo-pfaffenlautern',
  duration: 3.5,
  fps: 60,
  doc: {
    title: 'Turm-POV',
    chapter: 'Plan your Defense',
    camera: 'Kamera hinter einem Turm am Pfad, schaut über die Zinnen auf die anrückenden Ritter; langsamer Schwenk folgt dem vordersten Critter.',
    params: { mood: 'Lichtstimmung', fov: 'Brennweite', at: 'Pfadposition (0–1) des Turms', height: 'Kamerahöhe über dem Turmfeld', warmup: 'Sekunden Kampf vor dem ersten Bild', damageBoost: 'Turmschaden × Wert' },
  },
  params: { mood: 'golden', fov: 42, at: 0.5, height: 1.7, warmup: 7, damageBoost: 3 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.35, 0.85);
    look.dof({ focus: 4, aperture: 0.002, maxblur: 0.01 });
    const critters = ['KNIGHT', 'SAMURAI', 'CRUSADER', 'SIEGE_RAM', 'HANDGUNNER', 'CONDOTTERI'];
    await dir.preload({ critters });
    this.key = dir.towerNear(params.at);
    await dir.startBattle({
      speedBoost: 4, damageBoost: params.damageBoost, warmup: params.warmup, life: 48, healthFactor: 1.4,
      waves: critters.flatMap((iid, i) => [{ iid, count: 4, start: i * 0.8, gap: 1.6 }]),
    });
    look.bars(false);
    look.shadowAround(dir.hex(...this.key.split(',').map(Number)), 14);
  },

  camera(t, { dir, params, app }) {
    const [q, r] = this.key.split(',').map(Number);
    const tw = dir.hex(q, r);
    const sim = dir.battle;
    const lead = sim.critters.filter((c) => c.progress > params.at - 0.25 && c.progress < params.at + 0.05).sort((a, b) => b.progress - a.progress)[0];
    const target = lead ? dir.along(lead.progress, 0.5) : dir.along(params.at - 0.1, 0.5);
    const behind = dir.along(Math.min(1, params.at + 0.06));
    const dx = behind[0] - tw[0];
    const dz = behind[2] - tw[2];
    const n = Math.hypot(dx, dz) || 1;
    return handheld(keys([
      { t: 0, pos: [tw[0] + (dx / n) * 1.6, params.height, tw[2] + (dz / n) * 0.9], look: target, fov: params.fov, focus: 4 },
      { t: 3.5, pos: [tw[0] + (dx / n) * 1.6, params.height + 0.2, tw[2] + (dz / n) * 0.9], look: target, fov: params.fov - 6, focus: 4 },
    ], { ease: 'smooth' }), { amount: 0.012, roll: 0.3 })(t);
  },
};
