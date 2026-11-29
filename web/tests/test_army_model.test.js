/**
 * Tests for lib/army_model.js
 * Run with: node tests/test_army_model.test.js
 */

import {
  critterCountInWave, armyAttacks, attackStatus, waveTile, pickerOptions, spawnOnDeathText, eraOf,
} from '../js/lib/army_model.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const goblin = { iid: 'GOBLIN', slots: 1, era_index: 0, health: 10, speed: 1, armour: 0 };
const ogre = { iid: 'OGRE', slots: 3, era_index: 2, health: 50, speed: 0.5, armour: 1, is_boss: true,
  effective: { health: 55, speed: 0.5, armour: 1 } };
const rulers = { KING: { critter: { animation: 'assets/rulers/king' } } };

test('critterCountInWave floors by slot cost, at least 1', () => {
  eq(critterCountInWave(10, 3), 3);
  eq(critterCountInWave(1, 3), 1);
  eq(critterCountInWave(4, 0), 4);
});

test('eraOf maps index to roman + label', () => {
  eq(eraOf(0).roman, 'I');
  eq(eraOf(8).roman, 'IX');
});

test('armyAttacks finds the real attack by aid and the spy by army name', () => {
  const out = [
    { is_spy: true, army_name: 'Alpha', attack_id: 1 },
    { is_spy: false, army_aid: 2, attack_id: 2 },
  ];
  eq(armyAttacks(out, { aid: 2, name: 'Alpha' }).real.attack_id, 2);
  eq(armyAttacks(out, { aid: 2, name: 'Alpha' }).spy.attack_id, 1);
  eq(armyAttacks(out, { aid: 3, name: 'Beta' }), { real: null, spy: null });
});

test('attackStatus by phase', () => {
  eq(attackStatus({ phase: 'traveling', eta_seconds: 60 }), { label: 'Attacking', countdown: { prefix: 'ETA', seconds: 60 } });
  eq(attackStatus({ phase: 'in_siege', siege_remaining_seconds: 30 }).countdown.prefix, 'Siege');
  eq(attackStatus({ phase: 'in_battle' }).countdown, null);
});

test('waveTile: critter count, boss flag, ruler wave', () => {
  const ctx = { available: [goblin, ogre], sprites: { GOBLIN: { sprite: 'g.webp' } }, rulers, rulerName: 'Magnus' };
  const t = waveTile({ iid: 'GOBLIN', slots: 5, max_era: 1 }, ctx);
  eq([t.isRuler, t.count, t.hasSprite, t.era.roman], [false, 5, true, 'II']);
  eq(waveTile({ iid: 'OGRE', slots: 7 }, ctx).isBoss, true);
  const r = waveTile({ iid: 'KING', slots: 1 }, ctx);
  eq([r.isRuler, r.count, r.rulerName, r.hasSprite], [true, 1, 'Magnus', true]);
});

test('pickerOptions mutes era-locked critters and bosses used in another wave', () => {
  const armies = [{ aid: 1, waves: [{ iid: 'OGRE', max_era: 2 }, { iid: 'GOBLIN', max_era: 1 }] }];
  const p = pickerOptions({ armies, available: [goblin, ogre], rulers, aid: 1, waveIdx: 1 });
  const byIid = Object.fromEntries(p.critters.map((o) => [o.critter.iid, o]));
  eq(p.critters.map((o) => o.critter.iid), ['OGRE', 'GOBLIN']); // newest first
  eq(byIid.OGRE.muted, true);
  eq(byIid.OGRE.stats.health, 55); // server-upgraded stats
  eq(byIid.GOBLIN.selected, true);
  eq(byIid.GOBLIN.stats.health, 10); // base stats when the server sends no effective
});

test('pickerOptions: ruler muted when assigned elsewhere, selected on its own wave', () => {
  const ruler = { type: 'KING', name: 'Magnus', level: 3 };
  const armies = [{ aid: 1, waves: [{ iid: 'KING' }, { iid: 'GOBLIN' }] }];
  eq(pickerOptions({ armies, available: [goblin], ruler, rulers, aid: 1, waveIdx: 1 }).ruler.muted, true);
  const own = pickerOptions({ armies, available: [goblin], ruler, rulers, aid: 1, waveIdx: 0 });
  eq([own.ruler.selected, own.ruler.muted, own.currentRuler], [true, false, 'KING']);
});

test('spawnOnDeathText', () => {
  eq(spawnOnDeathText({ GOBLIN: 2, X: 0 }, { GOBLIN: { name: 'Goblin' } }), '2× Goblin');
  eq(spawnOnDeathText(null), '');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
