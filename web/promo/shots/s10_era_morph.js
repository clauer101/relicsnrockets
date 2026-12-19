/**
 * S10 — "Evolve through the Eras": the base changes its model on the beat (renaissance → industrial →
 * modern → future) while a dolly zoom (the camera backs off, the lens tightens) makes the base grow.
 */

import * as THREE from 'three';
import { handheld } from '../cinema/rig.js';

export default {
  id: 's10_era_morph',
  fixture: 'promo-late',
  duration: 4,
  fps: 60,
  doc: {
    title: 'Ären-Morph mit Dolly-Zoom',
    chapter: 'Evolve through the Eras',
    camera: 'Dolly-Zoom (Vertigo): Die Kamera fährt zurück, das Objektiv zieht zu – die Base bleibt gleich groß, der Hintergrund schrumpft. Die Base wechselt viermal im Takt.',
    params: { mood: 'Lichtstimmung', eras: 'Reihenfolge der Ären (Kommaliste)', beat: 'Sekunden pro Ära', dist0: 'Kameraabstand am Anfang', dist1: 'Kameraabstand am Ende', height: 'Kamerahöhe', width: 'Breite des gehaltenen Objekts in Weltmetern' },
  },
  params: { mood: 'golden', eras: 'renaissance,industrial,modern,future', beat: 0.9, dist0: 6, dist1: 17, height: 2.6, width: 6.5 },

  async setup({ look, dir, params }) {
    look.extendLand();
    look.mood(params.mood);
    look.glow(0.5, 0.8);
    look.dof({ focus: params.dist0, aperture: 0.0012, maxblur: 0.006 });
    const eras = params.eras.split(',');
    await dir.preload({ eras: [...eras, 'future'] });
    for (const e of eras) { dir.setEra(e); await new Promise((r) => setTimeout(r, 200)); await dir.settle(); }
    this.era = null;
    look.shadowAround(dir.base().center, 20);
  },

  update(t, dt, { dir, params }) {
    const eras = params.eras.split(',');
    const i = Math.min(eras.length - 1, Math.floor(t / params.beat));
    if (this.era !== eras[i]) { this.era = eras[i]; dir.setEra(this.era); }
  },

  camera(t, { dir, params }) {
    const c = dir.base().center;
    const g = dir.base().gate;
    const u = Math.min(1, t / 4);
    const e = u * u * (3 - 2 * u);
    const dist = params.dist0 + (params.dist1 - params.dist0) * e;
    // keep the base's width constant on screen: fov = 2 atan(width / (2 dist))
    const fov = (2 * Math.atan(params.width / (2 * dist)) * 180) / Math.PI;
    const dir3 = new THREE.Vector3(g.out[0], 0, g.out[2]).normalize();
    const pos = [c[0] - dir3.x * dist * 0.85 + dist * 0.3, params.height + dist * 0.14, c[2] - dir3.z * dist * 0.85 + dist * 0.25];
    return handheld(() => ({ pos, look: [c[0], 1.4, c[2]], fov, focus: Math.hypot(pos[0] - c[0], pos[2] - c[2]) }), { amount: 0.01, roll: 0.15 })(t);
  },
};
