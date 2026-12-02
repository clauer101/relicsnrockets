/**
 * Tests for lib/citizen_slider.js — the pure split math.
 * Run with: node tests/test_citizen_slider.test.js
 */

import { splitFromHandles, moveHandle, citizenSliderHtml } from '../js/lib/citizen_slider.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

test('splitFromHandles: counts and percentages', () => {
  eq(splitFromHandles(2, 3, 4), { merchant: 2, scientist: 1, artist: 1, p1: 50, p2: 75 });
  eq(splitFromHandles(0, 0, 3).artist, 3);
});

test('moveHandle: the left handle stays within [0, right]', () => {
  eq(moveHandle({ steps1: 1, steps2: 3 }, true, 5, 4), { steps1: 3, steps2: 3 });
  eq(moveHandle({ steps1: 1, steps2: 3 }, true, -2, 4), { steps1: 0, steps2: 3 });
});

test('moveHandle: the right handle stays within [left, total]', () => {
  eq(moveHandle({ steps1: 1, steps2: 3 }, false, 0, 4), { steps1: 1, steps2: 1 });
  eq(moveHandle({ steps1: 1, steps2: 3 }, false, 9, 4), { steps1: 1, steps2: 4 });
});

test('citizenSliderHtml: no citizens → message, no slider; icons are used', () => {
  eq(citizenSliderHtml({ merchant: 0, scientist: 0, artist: 0 }).includes('csl-wrap'), false);
  const html = citizenSliderHtml({ merchant: 1, scientist: 1, artist: 1 }, { icons: { merchant: 'M', scientist: 'S', artist: 'A' } });
  eq(html.includes('data-total="3"') && html.includes('>S</div>') && html.includes('>A</div>'), true);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
