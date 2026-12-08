/**
 * Tests for world/scene/base_assembly.js (hex math of the modular era bases; mirrors rnr_artwork footprint.py)
 * Run with: node tests/test_base_assembly.test.js
 */

import { outerEdges, convexCorners, gateEdges } from '../js/world/scene/base_assembly.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const FP = {
  single: [[0, 0]],
  '2-strip': [[0, 0], [1, 0]],
  '3-triangle': [[0, 0], [1, 0], [0, 1]],
  '4-block': [[0, 0], [1, 0], [0, 1], [1, 1]],
  '5-triangle': [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]],
};

test('outer edge and convex corner counts per footprint', () => {
  const got = Object.fromEntries(Object.entries(FP).map(([n, c]) => [n, [outerEdges(c).length, convexCorners(c).length]]));
  eq(got, { single: [6, 6], '2-strip': [10, 8], '3-triangle': [12, 9], '4-block': [14, 10], '5-triangle': [16, 11] });
});

test('a single cell has only convex ends', () => {
  eq([...new Set(outerEdges(FP.single).map((e) => e.ends))], ['cc']);
});

test('3-triangle: three concave corners give cf / fc ends', () => {
  const ends = outerEdges(FP['3-triangle']).map((e) => e.ends);
  eq(ends.filter((e) => e === 'cf').length, 3);
  eq(ends.filter((e) => e === 'fc').length, 3);
});

test('footprint cells accept {dq, dr} offsets', () => {
  eq(outerEdges([{ dq: 0, dr: 0 }, { dq: 1, dr: 0 }]).length, 10);
});

test('gate edge where the path enters the footprint', () => {
  const path = [{ q: 8, r: 5 }, { q: 7, r: 5 }, { q: 6, r: 5 }];
  eq(gateEdges(FP['3-triangle'], { q: 5, r: 5 }, path), [{ cell: [1, 0], normal: 330 }]);
});

test('no gate when the path does not reach the base', () => {
  eq(gateEdges(FP.single, { q: 0, r: 0 }, [{ q: 4, r: 4 }, { q: 3, r: 4 }]), []);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
