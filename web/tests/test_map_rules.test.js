/**
 * Tests for js/world/rules/map_rules.js — editor rules — and lib/format.js fmtStat
 * Run with: node tests/test_map_rules.test.js
 */

import { isTowerType, missingBaseMessage, placementChanges, storedSelect } from '../js/world/rules/map_rules.js';
import { fmtStat, fmtTowerEffects } from '../js/lib/format.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const map = () => new Map([
  ['0,0', { type: 'castle' }],
  ['1,0', { type: 'spawnpoint' }],
  ['2,0', { type: 'empty' }],
  ['3,0', { type: 'BASIC_TOWER' }],
  ['4,0', { type: 'void' }],
]);

test('isTowerType: iids are towers, base/terrain types are not', () => {
  eq(['BASIC_TOWER', 'castle', 'spawnpoint', 'empty', 'void', 'path', ''].map(isTowerType),
    [true, false, false, false, false, false, false]);
});

test('missingBaseMessage: null when both bases exist', () => eq(missingBaseMessage(map()), null));
test('missingBaseMessage: castle first, then spawnpoint', () => {
  const m = map();
  m.set('0,0', { type: 'empty' });
  eq(missingBaseMessage(m), '⚠️ No castle placed');
  m.set('0,0', { type: 'castle' });
  m.set('1,0', { type: 'empty' });
  eq(missingBaseMessage(m), '⚠️ No spawnpoint placed');
});

test('missingBaseMessage: an era base building counts as the castle', () => {
  const m = map();
  m.set('0,0', { type: 'building', iid: 'BASE_STONE', anchor: true });
  eq(missingBaseMessage(m), null);
  m.set('2,0', { type: 'BASIC_TOWER' });
  eq(missingBaseMessage(m), null); // placing a tower keeps the castle check passing
});

test('missingBaseMessage: BASE_CAMP is an ordinary building, not the castle', () => {
  const m = map();
  m.set('0,0', { type: 'building', iid: 'BASE_CAMP', anchor: true });
  eq(missingBaseMessage(m), '⚠️ No castle placed');
});

test('placementChanges: tower on empty tile', () => eq(placementChanges(map(), '2,0', 'BASIC_TOWER'), [['2,0', { type: 'BASIC_TOWER' }]]));
test('placementChanges: castle moves (old castle becomes empty)', () => {
  eq(placementChanges(map(), '2,0', 'castle'), [['0,0', { type: 'empty' }], ['2,0', { type: 'castle' }]]);
});
test('placementChanges: only on empty tiles', () => {
  eq(placementChanges(map(), '3,0', 'castle'), null);
  eq(placementChanges(map(), '4,0', 'BASIC_TOWER'), null);
  eq(placementChanges(map(), '9,9', 'BASIC_TOWER'), null);
});

test('storedSelect: first is the default and not stored', () => {
  eq([storedSelect('first'), storedSelect('last'), storedSelect('random')], [undefined, 'last', 'random']);
});

test('fmtStat: rounds float noise, drops trailing zeros', () => {
  eq([fmtStat(2.1000000000000005), fmtStat(2.5), fmtStat(3), fmtStat(1.23456), fmtStat(1.25, 1), fmtStat(undefined)],
    ['2.1', '2.5', '3', '1.23', '1.3', '0']);
});

test('fmtTowerEffects: upgraded float values are rounded', () => {
  eq(fmtTowerEffects({ burn_dps: 4.4000000000000004, splash_radius: 1.1000000000000001 }), '🔥 4.4 dps, 💥 1.1 hex');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
