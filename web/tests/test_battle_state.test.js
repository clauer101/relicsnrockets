/**
 * Tests for world/state/battle_state.js, lib/battle_time.js and lib/attacks.js
 * Run with: node tests/test_battle_state.test.js
 */

import { BattleState } from '../js/world/state/battle_state.js';
import { formatBattleClock, nextWaveText } from '../js/lib/battle_time.js';
import { pickWatchedAttack } from '../js/lib/attacks.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const SETUP_STRUCTS = [{ sid: 1, iid: 'BASIC_TOWER', q: 0, r: 0, shot_type: 0, projectile_y_offset: 0.2 }];

test('applyUpdate: new critters merge, missing critters are dropped', () => {
  const b = new BattleState();
  b.applyUpdate({ new_critters: [{ cid: 1, iid: 'SLAVE', max_health: 5, health: 5, path_progress: 0 }, { cid: 2, iid: 'SLAVE', health: 5, path_progress: 0 }] }, 0);
  b.applyUpdate({ critters: [{ cid: 1, health: 3, path_progress: 0.1 }], removed_critters: [{ cid: 2, reason: 'died', path_progress: 0.05, value: 4 }] }, 100);
  eq([...b.critters.keys()], [1]);
  eq([b.critters.get(1).iid, b.critters.get(1).health, b.critters.get(1).max_health], ['SLAVE', 3, 5]);
});

test('applyUpdate: removed critters and new shots are reported', () => {
  const b = new BattleState();
  b.setStructures(SETUP_STRUCTS);
  const r1 = b.applyUpdate({ critters: [], removed_critters: [{ cid: 9, reason: 'reached', damage: 1 }], shots: [{ source_sid: 1, target_cid: 5, path_progress: 0.2 }] });
  eq(r1.removed, [{ cid: 9, reason: 'reached', damage: 1 }]);
  eq(r1.newShots.map((s) => [s.source_sid, s.origin_q, s.projectile_y_offset]), [[1, 0, 0.2]]);
  const r2 = b.applyUpdate({ shots: [{ source_sid: 1, target_cid: 5, path_progress: 0.6 }] });
  eq(r2.newShots, []); // same shot, not new
  eq(b.shots.get('1_5').path_progress, 0.6);
  b.applyUpdate({ shots: [{ source_sid: 1, target_cid: 5, path_progress: 1 }] });
  eq(b.shots.size, 0);
});

test('applyUpdate: castle life, debuffs and wave info', () => {
  const b = new BattleState();
  b.applyUpdate({ defender_life: 7, defender_max_life: 10, debuffed_sids: [1, 2], wave_info: { wave_index: 1 } }, 500);
  eq([b.defenderLife, b.defenderMaxLife, [...b.debuffedSids], b.waveSnapshot], [7, 10, [1, 2], { wave_info: { wave_index: 1 }, receivedAt: 500 }]);
  b.applyUpdate({ wave_info: null });
  eq(b.waveSnapshot, null);
});

test('clearUnits keeps towers and life, reset clears everything', () => {
  const b = new BattleState();
  b.setStructures(SETUP_STRUCTS);
  b.applyUpdate({ new_critters: [{ cid: 1, health: 1, path_progress: 0 }], defender_life: 3 });
  b.clearUnits();
  eq([b.critters.size, b.structures.size, b.defenderLife, b.active], [0, 1, 3, false]);
  b.reset();
  eq([b.structures.size, b.defenderLife, b.phase], [0, null, 'waiting']);
});

test('formatBattleClock: mm:ss and negative countdown', () => {
  eq([formatBattleClock(0), formatBattleClock(65000), formatBattleClock(-9500)], ['00:00', '01:05', '-00:09']);
});

test('nextWaveText: siege countdown adds remaining siege time', () => {
  const snap = { wave_info: { wave_index: 2, total_waves: 5, critter_count: 8, critter_name: 'Slave', eta_ms: 4000 }, receivedAt: 1000 };
  eq(nextWaveText('in_battle', snap, 0, 2000), 'Next Wave (2/5): 8× Slave, eta: 3s');
  eq(nextWaveText('in_siege', snap, -10, 2000), 'Next Wave (2/5): 8× Slave, eta: 13s');
  eq(nextWaveText('in_battle', snap, 0, 9000), 'Next Wave (2/5): 8× Slave, eta: now');
  eq([nextWaveText('in_battle', null, 0, 0), nextWaveText('in_siege', null, 0, 0)], ['All waves done', '-']);
});

test('pickWatchedAttack: battle, then soonest siege, then nearest arrival', () => {
  const traveling = [{ attack_id: 1, phase: 'traveling', eta_seconds: 50 }, { attack_id: 2, phase: 'traveling', eta_seconds: 20 }];
  eq(pickWatchedAttack(traveling), 2);
  eq(pickWatchedAttack([...traveling, { attack_id: 3, phase: 'in_siege', siege_time: 30 }, { attack_id: 4, phase: 'in_siege', siege_time: 10 }]), 4);
  eq(pickWatchedAttack([...traveling, { attack_id: 5, phase: 'in_battle' }]), 5);
  eq(pickWatchedAttack([]), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
