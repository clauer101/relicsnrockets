/**
 * Tests for js/lib/replay_clock.js — replay playback clock
 * Run with: node tests/test_replay_clock.test.js
 */

import { ReplayClock } from '../js/lib/replay_clock.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const events = () => [
  { t: 0, type: 'battle_setup' },
  { t: 0, type: 'battle_status' },
  { t: 500, type: 'battle_update', n: 1 },
  { t: 1000, type: 'battle_update', n: 2 },
  { t: 2000, type: 'battle_summary' },
];
const types = (list) => list.map((e) => e.type + (e.n ?? ''));

test('before play: only the setup events (t <= 0) are due', () => {
  const c = new ReplayClock(events());
  eq(types(c.due(12345)), ['battle_setup', 'battle_status']);
  eq(c.due(99999).length, 0);
  eq(c.totalMs, 2000);
  eq(c.finished, false);
});
test('play: events are due by elapsed time', () => {
  const c = new ReplayClock(events());
  c.due(0);
  c.play(1000);
  eq(c.due(1400).length, 0);
  eq(types(c.due(1500)), ['battle_update1']);
  eq(types(c.due(3100)), ['battle_update2', 'battle_summary']);
  eq(c.finished, true);
});
test('speed scales elapsed time and stays continuous when changed while playing', () => {
  const c = new ReplayClock(events());
  c.due(0);
  c.play(0);
  c.setSpeed(2, 100);          // 100 ms played at 1×
  eq(c.elapsed(100), 100);
  eq(c.elapsed(300), 500);     // + 200 ms × 2
  eq(types(c.due(300)), ['battle_update1']);
  c.setSpeed(0.5, 300);
  eq(c.elapsed(1300), 1000);   // + 1000 ms × 0.5
});
test('pause holds the position; speed change while paused keeps it', () => {
  const c = new ReplayClock(events());
  c.play(0);
  c.pause(600);
  eq(c.playing, false);
  eq(c.elapsed(5000), 600);
  c.setSpeed(4, 5000);
  eq(c.elapsed(9000), 600);
  c.play(10000);
  eq(c.elapsed(10100), 1000);  // 600 + 100 × 4
});
test('rewind: back to the start, setup events due again', () => {
  const c = new ReplayClock(events());
  c.play(0);
  c.due(5000);
  eq(c.finished, true);
  c.rewind();
  eq(c.finished, false);
  eq(c.playing, false);
  eq(c.elapsed(9999), 0);
  eq(types(c.due(9999)), ['battle_setup', 'battle_status']);
});
test('empty replay', () => {
  const c = new ReplayClock([]);
  eq(c.totalMs, 0);
  eq(c.due(0).length, 0);
  eq(c.finished, true);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
