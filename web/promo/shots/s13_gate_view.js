/**
 * S13 — the view through the city gate: the camera stands inside, the doorway frames the picture, and outside the
 * army comes through the fields and over the bridge toward it. Focus pulls from the gate to the army.
 */

import { keys, handheld } from '../cinema/rig.js';

export default {
  id: 's13_gate_view',
  fixture: 'promo-valley',
  duration: 6,
  fps: 60,
  doc: {
    title: 'Blick durch das Stadttor',
    chapter: '(Spannung)',
    camera: 'Kamera im Labyrinth hinter dem offenen Stadttor, tief; das Tor als Rahmen. Draußen zieht die Armee durch die Felder über die Brücke auf das Tor zu (Anmarsch inszeniert), die Schärfe wandert vom Tor zu den Crittern. Langsame Fahrt durch das Tor, bis Armee, Fluss, Felder und Berge offen vor der Kamera liegen.',
    params: {
      mood: 'Lichtstimmung', camBack: 'Abstand der Kamera hinter dem Tor (Welteinheiten)', height: 'Kamerahöhe',
      fov: 'Brennweite in Grad', count: 'Anzahl Critter in der Kolonne', speed: 'Marschtempo (Pfadfelder pro Sekunde)',
      spacing: 'Abstand der Critter (Pfadfelder)', arrive: 'Zeitpunkt, zu dem der erste Critter das Tor erreicht (s)',
    },
  },
  params: { mood: 'dusk', camBack: 2.3, height: 0.75, fov: 44, count: 30, speed: 1.15, spacing: 0.8, arrive: 6.8 },

  async setup({ look, dir, params }) {
    await dir.stage(-1);
    look.showLand();
    look.mood(params.mood, { hemiIntensity: 1.15, sunIntensity: 2.4, fog: [40, 160] });
    look.shadowAround(dir.atGate(4), 18);
    look.glow(0.45, 0.8);
    look.dof({ focus: 3, aperture: 0.0016, maxblur: 0.009 });
    look.bars(false);
    const critters = ['SPECOPS', 'SMALL_TANK', 'MOTORBIKE', 'SIEGE_TANK', 'MECH_WARRIOR'];
    await dir.preload({ critters });
    await dir.settle();
    const a = await dir.approach({ iids: critters, count: params.count, spacing: params.spacing, speed: params.speed });
    a.column.lead = a.gateStep - params.arrive * params.speed;
    a.sync(0);
  },

  camera(t, { dir, params }) {
    const { camBack, height, fov } = params;
    return handheld(keys([
      { t: 0, pos: dir.atGate(-camBack, 0.15, height), look: dir.atGate(10, 0, 0.7), fov, focus: camBack },
      { t: 1.7, pos: dir.atGate(-camBack * 0.55, 0.08, height + 0.08), look: dir.atGate(10, 0, 0.7), fov, focus: camBack + 3 },
      { t: 3.3, pos: dir.atGate(-0.1, 0.05, height + 0.22), look: dir.atGate(10, 0.3, 0.6), fov: fov + 4, focus: 5 },
      { t: 6, pos: dir.atGate(0.85, 0.55, height + 0.65), look: dir.atGate(9, -1.2, 0.4), fov: fov + 8, focus: 5 },
    ], { ease: 'smooth' }), { amount: 0.01, roll: 0.15 })(t);
  },
};
