/**
 * Tests for lib/attacks.js — sortIncoming(), pickWatchedAttack()
 * Run with: node tests/test_attacks.test.js
 */

import { sortIncoming, pickWatchedAttack } from '../js/lib/attacks.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const trav = (id, eta) => ({ attack_id: id, phase: 'traveling', eta_seconds: eta });
const siege = (id, left) => ({ attack_id: id, phase: 'in_siege', siege_remaining_seconds: left });
const battle = (id, elapsed) => ({ attack_id: id, phase: 'in_battle', battle_elapsed_seconds: elapsed });

test('sortIncoming: traveling (longest ETA first), siege (longest left first), battle', () => {
  const sorted = sortIncoming([battle(1, 5), siege(2, 10), trav(3, 100), siege(4, 50), trav(5, 400)]);
  eq(sorted.map((a) => a.attack_id), [5, 3, 4, 2, 1]);
});

test('sortIncoming does not change its input', () => {
  const input = [trav(1, 10), trav(2, 20)];
  sortIncoming(input);
  eq(input.map((a) => a.attack_id), [1, 2]);
});

test('pickWatchedAttack: a running battle wins', () => {
  eq(pickWatchedAttack([trav(1, 5), siege(2, 5), battle(3, 5)]), 3);
});

test('pickWatchedAttack: no battle → the siege furthest along (least remaining)', () => {
  eq(pickWatchedAttack([trav(1, 5), siege(2, 90), siege(3, 20)]), 3);
});

test('pickWatchedAttack: only traveling → the nearest army (smallest ETA)', () => {
  eq(pickWatchedAttack([trav(1, 900), trav(2, 60), trav(3, 300)]), 2);
});

test('pickWatchedAttack: nothing incoming → null; unknown phases are ignored', () => {
  eq(pickWatchedAttack([]), null);
  eq(pickWatchedAttack([{ attack_id: 1, phase: 'finished' }]), null);
  eq(pickWatchedAttack([{ attack_id: 1, phase: 'finished' }, trav(2, 10)]), 2);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
