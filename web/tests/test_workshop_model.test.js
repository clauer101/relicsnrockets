/**
 * Tests for lib/workshop_model.js
 * Run with: node tests/test_workshop_model.test.js
 */

import { groupByEra } from '../js/lib/workshop_model.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const t = (iid, era) => ({ iid, era_index: era });

test('eras sorted newest first, both columns share an era row', () => {
  const rows = groupByEra({
    structures: [t('A', 0), t('B', 2), t('C', 2)],
    critters: [t('X', 2), t('Y', 1)],
  });
  eq(rows.map((r) => r.eraIndex), [2, 1, 0]);
  eq(rows[0].structures.map((i) => i.iid), ['B', 'C']);
  eq(rows[0].critters.map((i) => i.iid), ['X']);
});

test('an era with items in one column only keeps the other column empty', () => {
  const rows = groupByEra({ structures: [t('A', 0)], critters: [t('Y', 1)] });
  eq(rows.map((r) => [r.eraIndex, r.structures.length, r.critters.length]), [[1, 0, 1], [0, 1, 0]]);
});

test('item order inside an era is kept (server order)', () => {
  const rows = groupByEra({ structures: [t('B', 1), t('A', 1)], critters: [] });
  eq(rows[0].structures.map((i) => i.iid), ['B', 'A']);
});

test('nothing unlocked → no rows; missing era_index counts as era 0', () => {
  eq(groupByEra({ structures: [], critters: [] }), []);
  eq(groupByEra(null), []);
  eq(groupByEra({ structures: [{ iid: 'Z' }] })[0].eraIndex, 0);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
