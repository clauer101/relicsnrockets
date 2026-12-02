/**
 * Tests for lib/ruler_model.js
 * Run with: node tests/test_ruler_model.test.js
 */

import { xpProgress, skillView, auraView, rulerCard, skillTable, codexEntry, rulerName, rulerUnlockSource } from '../js/lib/ruler_model.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const def = {
  name: 'Maja', splash: 's.webp', description: 'd',
  skills: {
    q: { name: 'Greed', description: 'more gold', levels: [{ gold_modifier: 0.05 }, { gold_modifier: 0.1 }] },
    r: { name: 'Rush', levels: [{ gold_lump_sum_on_skill_up: 500 }] },
  },
  critter: { health_min: 100, health_max: 900, armour_min: 1, armour_max: 5, speed_min: 1, speed_max: 2, damage_min: 3, damage_max: 30 },
};
const ruler = {
  type: 'MAJA', name: 'Maja', xp: 2340.4, xp_target: 2500.2, level_progress: 0.68, at_max_level: false, q: 1, r: 0,
  skill_up: { q: { can: true, muted: false, hint: '', max_level: 5 }, r: { can: false, muted: true, hint: 'Requires ruler level 6', max_level: 3 } },
  aura_effects: { gold_modifier: 0.1, culture_modifier: 0.2 }, aura_choice: 'culture_modifier',
};

test('rulerName prefers the catalog name', () => {
  eq(rulerName(ruler, { MAJA: { name: 'Maja the Great' } }), 'Maja the Great');
  eq(rulerName({ type: 'X', name: 'Fallback' }, {}), 'Fallback');
});

test('xpProgress: server values, rounded and clamped', () => {
  eq(xpProgress(ruler), { pct: 68, xp: 2340, target: 2501, atMax: false });
  eq(xpProgress({ ...ruler, level_progress: 1.4 }).pct, 100);
});

test('skillView: level, server skill-up state, current and next values', () => {
  const v = skillView(ruler, def, 'q');
  eq([v.name, v.level, v.maxLevel, v.can, v.muted], ['Greed', 1, 5, true, false]);
  eq(v.lines.length, 1);
  eq(v.lines[0].current !== null && v.lines[0].next !== null, true);
  eq(v.lines[0].current === v.lines[0].next, false);
});

test('skillView: not learned → no current value; muted keeps the hint', () => {
  const v = skillView(ruler, def, 'r');
  eq([v.level, v.can, v.muted, v.hint], [0, false, true, 'Requires ruler level 6']);
  eq(v.lines[0].current, null);
  eq(v.lines[0].lump, true);
});

test('auraView: needs two choices; marks the active one', () => {
  eq(auraView({ aura_effects: { gold_modifier: 0.1 } }), null);
  const a = auraView(ruler);
  eq(a.options.map((o) => o.active), [false, true]);
  eq(a.active.key, 'culture_modifier');
});

test('rulerCard: level-1 lines and battle stats', () => {
  const c = rulerCard('MAJA', def);
  eq(c.skills.map((s) => s.name), ['Greed', 'Rush']);
  eq(c.combat, { health: 100, armour: 1, speed: 1, damage: 3 });
});

test('skillTable: union of effect keys, null cells where a level lacks one', () => {
  const t = skillTable({ levels: [{ gold_modifier: 0.05 }, { gold_modifier: 0.1, culture_modifier: 0.1 }] });
  eq(t.levelCount, 2);
  eq(t.rows.length, 2);
  eq(t.rows[1].cells[0], null);
  eq(skillTable({ levels: [] }), null);
});

test('codexEntry: tables per skill and level 1 → max battle stats', () => {
  const e = codexEntry('MAJA', def);
  eq(e.skills.map((s) => s.key), ['q', 'r']);
  eq(e.combat.health, [100, 900]);
});

test('rulerUnlockSource: the building (or research) carrying ruler_unlock', () => {
  const items = {
    buildings: { FIRE: { name: 'Fire Place', effects: { life_regen: 1 } }, TRIBAL_COUNCIL: { name: 'Tribal Council', effects: { ruler_unlock: 1 } } },
    knowledge: {},
  };
  eq(rulerUnlockSource(items), { kind: 'building', name: 'Tribal Council' });
  eq(rulerUnlockSource({ buildings: {}, knowledge: { LEAD: { name: 'Leadership', effects: { ruler_unlock: 1 } } } }), { kind: 'research', name: 'Leadership' });
  eq(rulerUnlockSource({ buildings: { A: { name: 'A', effects: {} } } }), null);
  eq(rulerUnlockSource(null), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
