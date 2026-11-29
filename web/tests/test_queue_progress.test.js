/**
 * Tests for lib/queue_progress.js
 * Run with: node tests/test_queue_progress.test.js
 */

import {
  queueProgress, effortPct, activeQueueItem, completedAndExcluded, queueItemStatus, sortedQueueEntries,
} from '../js/lib/queue_progress.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const speed2 = () => 2;

test('not started: remaining = full effort, 0 %', () => {
  const p = queueProgress({}, { effort: 100 }, 'A', 'buildings', speed2);
  eq([p.remaining, p.pct, p.wasStarted, p.remainSecs], [100, 0, false, 50]);
});

test('started: remaining from summary', () => {
  const p = queueProgress({ buildings: { A: 25 } }, { effort: 100 }, 'A', 'buildings', speed2);
  eq([p.remaining, p.pct, p.wasStarted, p.remainSecs], [25, 75, true, 12.5]);
});

test('stored value above full effort counts as not started', () => {
  const p = queueProgress({ buildings: { A: 150 } }, { effort: 100 }, 'A', 'buildings', speed2);
  eq([p.remaining, p.wasStarted], [100, false]);
});

test('zero speed: seconds fall back to effort', () => {
  const p = queueProgress({ buildings: { A: 30 } }, { effort: 100 }, 'A', 'buildings', () => 0);
  eq(p.remainSecs, 30);
});

test('effortPct clamps and handles zero effort', () => {
  eq([effortPct(0, 5), effortPct(100, -10), effortPct(100, 200)], [0, 100, 0]);
});

test('activeQueueItem: idle queue → null', () => {
  eq(activeQueueItem({}, {}, 'research'), null);
});

test('activeQueueItem: research item with name and progress', () => {
  const summary = { research_queue: 'K1', knowledge: { K1: 50 } };
  const items = { knowledge: { K1: { name: 'Iron Tips', effort: 200 } } };
  const a = activeQueueItem(summary, items, 'research');
  eq([a.iid, a.name, a.pct], ['K1', 'Iron Tips', 75]);
});

test('completedAndExcluded: both directions', () => {
  const catalog = { EPIC: { excludes: ['OTHER'] }, LATER: { excludes: ['DONE'] }, DONE: {} };
  const { completed, excluded } = completedAndExcluded(
    { completed_buildings: ['EPIC', 'DONE'] }, catalog, ['completed_buildings']);
  eq([[...completed].sort(), [...excluded].sort()], [['DONE', 'EPIC'], ['LATER', 'OTHER']]);
});

test('queueItemStatus precedence', () => {
  const ctx = { completed: new Set(['A']), excluded: new Set(['A', 'B']), activeIid: 'C' };
  eq(['A', 'B', 'C', 'D'].map((i) => queueItemStatus(i, ctx)), ['completed', 'excluded', 'in-progress', 'available']);
});

test('sortedQueueEntries: by cost, active first', () => {
  const map = { X: { costs: { gold: 30 } }, Y: { costs: { gold: 10 } }, Z: { costs: { gold: 20 } } };
  eq(sortedQueueEntries(map, null).map(([i]) => i), ['Y', 'Z', 'X']);
  eq(sortedQueueEntries(map, 'X').map(([i]) => i), ['X', 'Y', 'Z']);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
