/**
 * Tests for lib/ground_cover.js — cover field and tile-top layout
 * Run with: node tests/test_ground_cover.test.js
 */

import { hexCentre, coverAt, discGeometry, tileTopArea, COVER_TEXTURES, TILE_RADIUS, TILE_GAP } from '../js/lib/ground_cover.js';
import { hexToPixel, hexDisk, hexNeighbors } from '../js/lib/hex.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function ok(cond, msg) { if (!cond) throw new Error(msg); }

/** Centres (game units) of every hex in `keys` (axial "q,r" strings or {q, r}). */
function centresOf(cells) {
  return cells.map(({ q, r }) => hexCentre(q, r));
}
/** All hexes within `radius` of (0, 0) except `same`. */
function foreignAround(radius, same) {
  const sameKeys = new Set(same.map(({ q, r }) => `${q},${r}`));
  return centresOf(hexDisk(0, 0, radius).filter(({ q, r }) => !sameKeys.has(`${q},${r}`)));
}
/** Point inside tile (q, r) at `frac` of its apothem towards neighbour direction `dir`. */
function towards(q, r, dir, frac) {
  const c = hexCentre(q, r);
  const n = hexCentre(dir.q, dir.r);
  const len = Math.hypot(n.x, n.y);
  const ap = (TILE_RADIUS - TILE_GAP / 2) * Math.cos(Math.PI / 6);
  return { x: c.x + ((n.x / len) * ap * frac), y: c.y + ((n.y / len) * ap * frac) };
}

const ORIGIN = { q: 0, r: 0 };
const CENTRE = hexCentre(0, 0);

// ── hex geometry ─────────────────────────────────────────────────────────────

test('hexCentre matches hexToPixel(q, r, 1)', () => {
  for (const [q, r] of [[0, 0], [1, 0], [-2, 3], [4, -1]]) {
    const a = hexCentre(q, r), b = hexToPixel(q, r, 1);
    ok(Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9, `(${q},${r})`);
  }
});

test('COVER_TEXTURES: five eras with a url and a positive repeat', () => {
  const eras = Object.keys(COVER_TEXTURES);
  ok(eras.length === 5, `got ${eras.length}`);
  for (const era of eras) {
    ok(COVER_TEXTURES[era].url.startsWith('/assets/ground/'), era);
    ok(COVER_TEXTURES[era].repeat > 0, era);
  }
});

// ── cover field ──────────────────────────────────────────────────────────────

test('lone building: cover full in the middle', () => {
  const { cover } = coverAt(CENTRE.x, CENTRE.y, foreignAround(3, [ORIGIN]));
  ok(cover > 0.95, `centre cover ${cover}`);
});

test('lone building: cover runs out at the rim towards an empty neighbour', () => {
  const { cover } = coverAt(...Object.values(towards(0, 0, { q: 1, r: 0 }, 1)), foreignAround(3, [ORIGIN]));
  ok(cover < 0.2, `rim cover ${cover}`);
});

test('two neighbours of one era: the covers join (more cover at the shared edge than alone)', () => {
  const p = towards(0, 0, { q: 1, r: 0 }, 0.85);
  const alone = coverAt(p.x, p.y, foreignAround(3, [ORIGIN])).cover;
  const pair = coverAt(p.x, p.y, foreignAround(3, [ORIGIN, { q: 1, r: 0 }])).cover;
  ok(pair > alone + 0.2, `alone ${alone.toFixed(3)} pair ${pair.toFixed(3)}`);
});

test('surrounded by six same-era tiles: the tile is covered everywhere (no grass shows)', () => {
  const ring = hexNeighbors(0, 0);
  const same = [ORIGIN, ...ring];
  const foreign = foreignAround(3, same);
  const RIM = TILE_RADIUS - TILE_GAP / 2;
  const samples = [[0, 0]];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    samples.push([0.97 * RIM * Math.cos(a), 0.97 * RIM * Math.sin(a)]);     // corners
    samples.push([0.6 * RIM * Math.cos(a + 0.5), 0.6 * RIM * Math.sin(a + 0.5)]);
  }
  for (const [x, y] of samples) {
    const { cover } = coverAt(x, y, foreign);
    ok(cover > 0.9, `sample (${x.toFixed(2)},${y.toFixed(2)}) cover ${cover.toFixed(3)}`);
  }
});

test('band is 0 on full grass and on full cover, positive in between', () => {
  const full = coverAt(CENTRE.x, CENTRE.y, foreignAround(3, [ORIGIN]));
  ok(full.band < 0.1, `band at full cover ${full.band}`);
  let maxBand = 0;
  for (let i = 0; i <= 40; i++) {
    const p = towards(0, 0, { q: 1, r: 0 }, i / 40);
    maxBand = Math.max(maxBand, coverAt(p.x, p.y, foreignAround(3, [ORIGIN])).band);
  }
  ok(maxBand > 0.3, `max band ${maxBand}`);
});

// ── tile-top layout ──────────────────────────────────────────────────────────

test('discGeometry: triangles cover the tile top exactly', () => {
  const { positions, indices } = discGeometry(14);
  let area = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
    const ax = positions[2 * a], az = positions[2 * a + 1];
    const bx = positions[2 * b], bz = positions[2 * b + 1];
    const cx = positions[2 * c], cz = positions[2 * c + 1];
    area += 0.5 * Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az));
  }
  const want = tileTopArea();
  ok(Math.abs(area - want) / want < 1e-3, `area ${area} want ${want}`);
});

test('discGeometry: every triangle is counter-clockwise seen from +Y', () => {
  const { positions, indices } = discGeometry(14);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
    const ax = positions[2 * a], az = positions[2 * a + 1];
    const bx = positions[2 * b], bz = positions[2 * b + 1];
    const cx = positions[2 * c], cz = positions[2 * c + 1];
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    ok(ny >= -1e-12, `triangle ${t / 3} faces down (${ny})`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) throw new Error(`${failed} test(s) failed`);
