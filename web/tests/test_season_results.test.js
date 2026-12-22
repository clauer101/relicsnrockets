/**
 * Tests for js/lib/season_results.js — podium, award places, era firsts
 * Run with: node tests/test_season_results.test.js
 */

import { rankPlaces, myStanding, awardRows, artifactHoldRow, podium, eraFirstRows, sameUid, AWARDS } from '../js/lib/season_results.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const names = (place) => place.items.map((i) => i.name);

test('rankPlaces: ties share a place, three places at most', () => {
  const items = [{ name: 'a', v: 5 }, { name: 'b', v: 9 }, { name: 'c', v: 9 }, { name: 'd', v: 7 }, { name: 'e', v: 1 }];
  const { sorted, places } = rankPlaces(items, (i) => i.v);
  eq(places.map((p) => p.value), [9, 7, 5]);
  eq(names(places[0]), ['b', 'c']);
  eq(sorted.map((i) => i.name), ['b', 'c', 'd', 'a', 'e']);
});

test('rankPlaces: empty input and fewer than three places', () => {
  eq(rankPlaces([], () => 0).places, []);
  eq(rankPlaces([{ v: 2 }, { v: 2 }], (i) => i.v).places.length, 1);
});

test('myStanding: podium place, or only the position below the podium', () => {
  const items = [1, 2, 3, 4, 5].map((uid) => ({ uid, v: 10 - uid }));
  const ranking = rankPlaces(items, (i) => i.v);
  eq(myStanding(ranking, (i) => i.uid === 2), { place: 2, position: 2 });
  eq(myStanding(ranking, (i) => i.uid === 5), { place: null, position: 5 });
  eq(myStanding(ranking, (i) => i.uid === 99), { place: null, position: null });
});

test('sameUid: number against string, never null', () => {
  eq([sameUid(7, '7'), sameUid(7, 8), sameUid(null, null), sameUid(undefined, 1)], [true, false, false, false]);
});

test('awardRows: one row per award, missing values count as zero', () => {
  const empires = [{ uid: 1, name: 'A', artifacts: 3 }, { uid: 2, name: 'B' }];
  const rows = awardRows(empires, '2');
  eq(rows.length, AWARDS.length);
  const art = rows.find((r) => r.award.key === 'artifacts');
  eq(art.places[0].items.map((e) => e.name), ['A']);
  eq(art.mine.position, 2);
  eq(art.mine.empire.name, 'B');
  eq(rows.find((r) => r.award.key === 'towers_sold').places[0].items.length, 2); // 0 = 0: both share place 1
});

test('award texts use the empire fields', () => {
  const e = { research_count: 4 };
  const byKey = (k) => AWARDS.find((a) => a.key === k);
  eq(byKey('research_effort').fmt(1500, e), '1.50k effort, 4 items');
  eq(byKey('longest_battle_ms').fmt(125000), '2m 5s');
  eq(byKey('tile_count').fmt(12), '12 tiles');
});

test('artifactHoldRow: ranked by held seconds; none when empty', () => {
  eq(artifactHoldRow([], 1), null);
  const row = artifactHoldRow([{ uid: 1, held_secs: 10 }, { uid: 2, held_secs: 99 }], 1);
  eq(row.places[0].items[0].uid, 2);
  eq(row.mine, { place: 2, position: 2, row: { uid: 1, held_secs: 10 } });
});

test('podium: places with members only, team flag, culture lines', () => {
  const empires = [{ uid: 1, name: 'A', culture: 100 }, { uid: 2, name: 'B', culture: 80 }];
  const p = podium(empires, [
    { members: [{ uid: 2, name: 'B' }, { uid: 3, name: 'C' }], pooled_culture: 150 },
    { members: [{ uid: 1, name: 'A' }], pooled_culture: 100 },
    { members: [] },
  ]);
  eq(p.places.map((x) => [x.rank, x.medal, x.names, x.isTeam]), [[1, '🥇', ['B', 'C'], true], [2, '🥈', ['A'], false]]);
  eq(p.lines, [
    { label: '🎭 Most Culture Points (Team)', names: ['B', 'C'], value: 150 },
    { label: '🎖 Best Individual', names: ['A'], value: 100 },
  ]);
});

test('podium: the best-individual line is dropped when it repeats the solo winner', () => {
  const empires = [{ uid: 1, name: 'A', culture: 100 }, { uid: 2, name: 'B', culture: 80 }];
  const p = podium(empires, [{ members: [{ uid: 1, name: 'A' }], pooled_culture: 100 }]);
  eq(p.lines.map((l) => l.label), ['🎭 Most Culture Points']);
});

test('eraFirstRows: era order, own row marked, eras nobody reached skipped', () => {
  const rows = eraFirstRows(
    [{ era_key: 'bronze', empire_name: 'B', uid: 2 }, { era_key: 'stone', empire_name: 'A', uid: 1 }],
    ['stone', 'neolithic', 'bronze'], 2,
  );
  eq(rows, [{ era: 'Stone Age', empire: 'A', isMe: false }, { era: 'Bronze Age', empire: 'B', isMe: true }]);
  eq(eraFirstRows([{ era_key: 'iron', empire_name: 'X', uid: 1 }], [], 1).length, 1);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
