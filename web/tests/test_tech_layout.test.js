/**
 * Tests for lib/tech_layout.js
 * Run with: node tests/test_tech_layout.test.js
 */

import { layoutTree, eraDepths, techStatus, unlocksOf } from '../js/lib/tech_layout.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const K = (era, requirements = []) => ({ item_type: 'knowledge', era, requirements, name: 'n' });
const catalog = {
  A: K('stone'), B: K('stone'), C: K('stone', ['A']), D: K('stone', ['A', 'B']),
  E: K('neolithic', ['C']), F: K('neolithic', ['E']),
  TOWER: { item_type: 'structure', era: 'stone', requirements: ['A'], name: 'Tower' },
  HUT: { item_type: 'building', era: 'stone', requirements: ['A', 'MISSING'], name: 'Hut' },
};

test('eraDepths: longest same-era chain; cross-era requirements ignored', () => {
  eq([...eraDepths(['A', 'B', 'C', 'D'], catalog)], [['A', 0], ['B', 0], ['C', 1], ['D', 1]]);
  eq([...eraDepths(['E', 'F'], catalog)], [['E', 0], ['F', 1]]);
});

test('layoutTree: one row per depth, eras in order', () => {
  eq(layoutTree(catalog, 4), [
    { era: 'stone', rows: [['A', 'B'], ['C', 'D']] },
    { era: 'neolithic', rows: [['E'], ['F']] },
  ]);
});

test('layoutTree: wide rows split evenly', () => {
  const wide = Object.fromEntries('ABCDE'.split('').map((k) => [k, K('stone')]));
  eq(layoutTree(wide, 3)[0].rows.map((r) => r.length), [3, 2]);
  eq(layoutTree(wide, 1)[0].rows.length, 5);
});

test('techStatus: done / research / avail / excluded / locked', () => {
  const items = { catalog: { ...catalog, X: { ...K('stone'), excludes: ['Y'] }, Y: K('stone') }, knowledge: { B: {}, Y: {} } };
  const summary = { completed_research: ['A', 'X'], research_queue: 'C' };
  eq(['A', 'C', 'B', 'Y', 'D'].map((i) => techStatus(i, summary, items)), ['done', 'research', 'avail', 'excluded', 'locked']);
});

test('unlocksOf: buildings, towers and units by required knowledge', () => {
  eq(unlocksOf(catalog), { A: [{ type: 'w', iid: 'TOWER', name: 'Tower' }, { type: 'b', iid: 'HUT', name: 'Hut' }] });
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
