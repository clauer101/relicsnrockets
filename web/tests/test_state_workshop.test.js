/**
 * Tests for state.setWorkshop — an identical refresh must not emit.
 * Run with: node tests/test_state_workshop.test.js
 */

import { state } from '../js/state.js';
import { eventBus } from '../js/events.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const events = [];
eventBus.on('state:workshop', (d) => events.push(d));

test('first data is stored and emitted', () => {
  eq(state.setWorkshop({ unlocked: true, structures: [{ iid: 'A', price: 10 }] }), true);
  eq(events.length, 1);
  eq(state.workshop.structures[0].iid, 'A');
});

test('an identical refresh emits nothing and reports no change', () => {
  eq(state.setWorkshop({ unlocked: true, structures: [{ iid: 'A', price: 10 }] }), false);
  eq(events.length, 1);
});

test('a changed price emits again with the new data', () => {
  eq(state.setWorkshop({ unlocked: true, structures: [{ iid: 'A', price: 40 }] }), true);
  eq(events.length, 2);
  eq(state.workshop.structures[0].price, 40);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
