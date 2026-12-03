/**
 * Tests for world/ui/empire_badges.js
 * Run with: node tests/test_empire_badges.test.js
 */

import { EmpireBadges } from '../js/world/ui/empire_badges.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}
const mem = () => { const m = {}; return { getItem: (k) => m[k] ?? null, setItem: (k, v) => { m[k] = v; } }; };
const sum = (culture, price, level = 0) => ({ resources: { culture }, citizen_price: price, ruler: level ? { level } : null });

test('citizens: pending when affordable, read on visit, re-armed after dipping below the price', () => {
  const b = new EmpireBadges(mem());
  b.update(sum(50, 100));
  eq(b.pending.citizens, false);
  b.update(sum(120, 100));
  eq(b.pending.citizens, true);
  b.setViewing('citizens', sum(120, 100));
  eq(b.pending.citizens, false);
  b.setViewing(null, sum(500, 100));
  eq(b.pending.citizens, false); // still read while affordable
  b.update(sum(10, 100));
  b.update(sum(150, 100));
  eq(b.pending.citizens, true);
});

test('citizens: stays read while the tab is open and the culture grows', () => {
  const b = new EmpireBadges(mem());
  b.setViewing('citizens', sum(10, 100));
  b.update(sum(120, 100));
  eq(b.pending.citizens, false);
});

test('ruler: first look is the baseline, a level-up is pending until the tab is visited', () => {
  const store = mem();
  const b = new EmpireBadges(store);
  b.update(sum(0, 100, 3));
  eq(b.pending.ruler, false);
  b.update(sum(0, 100, 4));
  eq(b.pending.ruler, true);
  eq(new EmpireBadges(store).pending.ruler, false); // fresh instance has no state yet
  const again = new EmpireBadges(store);
  again.update(sum(0, 100, 4));
  eq(again.pending.ruler, true); // persisted baseline is level 3
  again.setViewing('ruler', sum(0, 100, 4));
  eq(again.pending.ruler, false);
  again.setViewing(null, sum(0, 100, 4));
  eq(again.pending.ruler, false);
});

test('no ruler: never pending; listeners fire only on change', () => {
  const b = new EmpireBadges(mem());
  const seen = [];
  b.onChange((p) => seen.push(p.citizens));
  b.update(sum(0, 100));
  b.update(sum(0, 100));
  b.update(sum(200, 100));
  b.update(sum(300, 100));
  eq([b.pending.ruler, seen], [false, [true]]);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
