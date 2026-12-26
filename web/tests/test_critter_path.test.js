/**
 * Tests for critterHexPos() in js/lib/hex.js: critters walk rounded turns
 * Run with: node tests/test_critter_path.test.js
 */

import { critterHexPos, hexToPixel } from '../js/lib/hex.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function ok(cond, msg) { if (!cond) throw new Error(msg); }

const HEX_STEP = Math.sqrt(3);
// straight, a 60° turn, then a sharp 120° turn
const PATH = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }, { q: 2, r: 1 }, { q: 1, r: 1 }, { q: 0, r: 1 }];
const last = PATH.length - 1;
const at = (path, u) => { const p = critterHexPos(path, u / (path.length - 1)); return hexToPixel(p.q, p.r, 1); };
const center = (p) => hexToPixel(p.q, p.r, 1);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('starts and ends on the hex centers', () => {
  ok(dist(at(PATH, 0), center(PATH[0])) < 1e-9, 'start');
  ok(dist(at(PATH, last), center(PATH[last])) < 1e-9, 'end');
});

test('a straight path is walked in a straight line at constant speed', () => {
  const path = [0, 1, 2, 3].map((q) => ({ q, r: 0 }));
  for (let u = 0; u <= 3; u += 0.05) {
    const p = critterHexPos(path, u / 3);
    ok(Math.abs(p.q - u) < 1e-9 && Math.abs(p.r) < 1e-9, `u=${u}: ${JSON.stringify(p)}`);
  }
});

test('turns are cut, but the critter stays on the road', () => {
  for (const i of [2, 3]) {
    const off = dist(at(PATH, i), center(PATH[i]));
    ok(off < 0.4, `hex ${i}: ${off} off the center`);
    ok(off > 0.1, `hex ${i} is not rounded`);
  }
});

test('no jumps and no kinks: position and heading change gradually', () => {
  const du = 0.01;
  let heading = null;
  for (let u = 0; u + du <= last; u += du) {
    const a = at(PATH, u);
    const b = at(PATH, u + du);
    ok(dist(a, b) <= du * HEX_STEP + 1e-9, `jump at u=${u}`);
    const next = Math.atan2(b.y - a.y, b.x - a.x);
    if (heading !== null) {
      const turn = Math.abs(Math.atan2(Math.sin(next - heading), Math.cos(next - heading)));
      ok(turn < 0.1, `kink of ${turn} rad at u=${u}`);
    }
    heading = next;
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
