/**
 * S10 — "Evolve through the Eras": the base changes its model on the beat (renaissance → industrial →
 * modern → future), the city wall with its gate and the harbor change with it. A dolly zoom over the lake (the
 * camera backs off, the lens tightens) makes the base grow.
 */

import { handheld } from '../cinema/rig.js';

export default {
  id: 's10_era_morph',
  fixture: 'promo-valley',
  duration: 4,
  cuts: [0.9, 1.8, 2.7],
  fps: 60,
  doc: {
    title: 'Ären-Morph mit Dolly-Zoom',
    chapter: 'Evolve through the Eras',
    camera: 'Dolly-Zoom (Vertigo): Die Kamera fährt zurück, das Objektiv zieht zu – die Base bleibt gleich groß, der Hintergrund schrumpft. Blick vom See: Base, Hafen und Stadtmauer wechseln gemeinsam viermal im Takt die Ära.',
    params: { mood: 'Lichtstimmung', eras: 'Reihenfolge der Ären (Kommaliste)', beat: 'Sekunden pro Ära', dist0: 'Kameraabstand am Anfang', dist1: 'Kameraabstand am Ende', height: 'Kamerahöhe', angle: 'Blickwinkel (Grad, 90 = von Osten über den See)', width: 'Breite des gehaltenen Objekts in Weltmetern' },
  },
  params: { mood: 'golden', eras: 'renaissance,industrial,modern,future', beat: 0.9, dist0: 10.5, dist1: 24, height: 3.2, angle: 92, width: 10 },

  async setup({ look, dir, params }) {
    await dir.stage(-1);
    look.showLand();
    look.mood(params.mood, { sunIntensity: 2.2 });
    look.glow(0.3, 0.9);
    look.dof({ focus: params.dist0, aperture: 0.0012, maxblur: 0.006 });
    const eras = params.eras.split(',');
    await dir.preload({ eras: [...eras, 'future'] });
    for (const e of eras) { dir.setEra(e); await new Promise((r) => setTimeout(r, 200)); await dir.settle(); }
    this.era = null;
    look.shadowAround(dir.at(5, -3), 20);
  },

  update(t, dt, { dir, params }) {
    const eras = params.eras.split(',');
    const i = Math.min(eras.length - 1, Math.floor(t / params.beat));
    if (this.era !== eras[i]) { this.era = eras[i]; dir.setEra(this.era); }
  },

  camera(t, { dir, params }) {
    const c = dir.base().center;
    const u = Math.min(1, t / 4);
    const e = u * u * (3 - 2 * u);
    const dist = params.dist0 + (params.dist1 - params.dist0) * e;
    // keep the base's width constant on screen: fov = 2 atan(width / (2 dist))
    const fov = (2 * Math.atan(params.width / (2 * dist)) * 180) / Math.PI;
    const a = (params.angle * Math.PI) / 180;
    const pos = [c[0] + Math.sin(a) * dist, params.height + dist * 0.13, c[2] + Math.cos(a) * dist];
    return handheld(() => ({ pos, look: [c[0] + 1.5, 1.7, c[2] + 0.4], fov, focus: dist }), { amount: 0.01, roll: 0.15 })(t);
  },
};
