/**
 * Tests for lib/citizen_group.js — the pure layout and role assignment.
 * Run with: node tests/test_citizen_group.test.js
 */

import { groupLayout, assignRoles } from '../js/lib/citizen_group.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function ok(cond, msg) {
  if (!cond) throw new Error(msg);
}

const rows = (l) => Math.max(...l.figures.map((f) => f.row)) + 1;

test('groupLayout: one figure per citizen, inside the width', () => {
  for (const n of [0, 1, 5, 13, 14, 30, 80, 300]) {
    const l = groupLayout(n, 340);
    if (n <= 60) ok(l.figures.length === n, `${n}: ${l.figures.length} figures`);
    ok(l.figures.every((f) => f.x >= 0 && f.x + f.w <= 340), `${n}: outside`);
    ok(l.height <= 110, `${n}: height ${l.height}`);
  }
});

test('groupLayout: every citizen is drawn, also very many', () => {
  ok(groupLayout(300, 340).figures.length === 300, 'missing figures');
});

test('groupLayout: side by side while there is room', () => {
  ok(rows(groupLayout(10, 340)) === 1, 'rows');
});

test('groupLayout: deeper in the middle than at the sides', () => {
  const l = groupLayout(30, 340);
  const inBand = (from, to) => l.figures.filter((f) => f.x >= from && f.x < to).length;
  ok(rows(l) >= 3, `rows ${rows(l)}`);
  ok(inBand(113, 227) > inBand(0, 113) && inBand(113, 227) > inBand(227, 340), 'no bell');
});

test('assignRoles: exact counts', () => {
  const roles = assignRoles({ merchant: 7, scientist: 4, artist: 2 });
  const count = (r) => roles.filter((x) => x === r).length;
  ok(count('merchant') === 7 && count('scientist') === 4 && count('artist') === 2, roles.join());
});

test('assignRoles: one slider step changes exactly one figure', () => {
  for (let m = 0; m < 20; m++) {
    const a = assignRoles({ merchant: m, scientist: 20 - m, artist: 5 });
    const b = assignRoles({ merchant: m + 1, scientist: 19 - m, artist: 5 });
    ok(a.filter((r, i) => r !== b[i]).length === 1, `step ${m}`);
  }
});

test('assignRoles: mixed, no blocks of one role', () => {
  const roles = assignRoles({ merchant: 10, scientist: 10, artist: 10 });
  let run = 1;
  for (let i = 1; i < roles.length; i++) {
    run = roles[i] === roles[i - 1] ? run + 1 : 1;
    ok(run <= 2, `block at ${i}: ${roles.join()}`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
