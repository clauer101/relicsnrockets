/**
 * Tests for js/world/rules/wall_rules.js and empireOutline()
 * Run with: node tests/test_wall_rules.test.js
 */

import { isWall, currentWall, wallLayout, wallLayoutFor, structureClaimsTap } from '../js/world/rules/wall_rules.js';
import { empireOutline } from '../js/lib/fog_geometry.js';
import { APOTHEM, gateFlanks, gateLength, gateSpec, stretchGate, wallMatrix } from '../js/world/scene/wall_geometry.js';
import { DIRS, critterHexPos, drawnPath, hexToPixel, pathEntry } from '../js/lib/hex.js';
import * as THREE from 'three';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`✓ ${name}`); passed++; }
  catch (e) { console.error(`✗ ${name}\n  ${e.message}`); failed++; }
}
function eq(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`Expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

const catalog = {
  EARTH_WALL: { placement: 'border' },
  PALISADE: { placement: 'border', builds_on: ['EARTH_WALL'] },
  CITY_WALLS: { placement: 'border', builds_on: ['PALISADE'] },
  HOUSE: { placement: 'tile' },
};

test('isWall: only border placement', () => {
  eq([isWall(catalog.EARTH_WALL), isWall(catalog.HOUSE), isWall(undefined)], [true, false, false]);
});

test('currentWall: highest completed level wins, predecessors are replaced', () => {
  eq(currentWall({ buildings: { EARTH_WALL: 0, PALISADE: 0, HOUSE: 0 } }, catalog), { iid: 'PALISADE', underConstruction: false });
});

test('currentWall: a level under construction replaces the completed one', () => {
  eq(currentWall({ buildings: { EARTH_WALL: 0, PALISADE: 40 } }, catalog), { iid: 'PALISADE', underConstruction: true });
});

test('currentWall: the first wall is shown while it is built; none before', () => {
  eq(currentWall({ buildings: { EARTH_WALL: 10 } }, catalog), { iid: 'EARTH_WALL', underConstruction: true });
  eq(currentWall({ buildings: { HOUSE: 0 } }, catalog), null);
  eq(currentWall(null, catalog), null);
});

test('empireOutline: a single tile has six edges, two joined tiles ten, void tiles are not own', () => {
  eq(empireOutline(new Map([['0,0', { type: 'empty' }]])).length, 6);
  eq(empireOutline(new Map([['0,0', { type: 'empty' }], ['1,0', { type: 'path' }]])).length, 10);
  eq(empireOutline(new Map([['0,0', { type: 'empty' }], ['1,0', { type: 'void' }]])).length, 6);
});

const cells = (list) => new Map(list.map(([q, r]) => [`${q},${r}`, { type: 'empty' }]));

test('wallLayout: a single tile has six convex pieces facing outward, none needs clipping', () => {
  const pieces = wallLayout(empireOutline(cells([[0, 0]]))).pieces;
  eq(pieces.length, 6);
  eq(pieces.every((p) => p.minus === 'convex' && p.plus === 'convex' && !p.clip), true);
  eq(new Set(pieces.map((p) => p.yaw.toFixed(3))).size, 6);
});

test('wallLayout: a piece is clipped as soon as one end is concave', () => {
  const pieces = wallLayout(empireOutline(cells([[0, 0], [1, 0], [2, 0], [1, -1], [0, 1], [1, 1]]))).pieces;
  eq(pieces.every((p) => p.clip === (p.minus === 'concave' || p.plus === 'concave')), true);
  eq(pieces.some((p) => p.clip), true);
});

test('wallLayout: every outline corner of a closed outline is convex or concave, never straight', () => {
  const pieces = wallLayout(empireOutline(cells([[0, 0], [1, 0], [2, 0], [1, -1], [0, 1], [1, 1]]))).pieces;
  eq(pieces.flatMap((p) => [p.minus, p.plus]).includes('straight'), false);
});

test('wallLayout: neighbors agree on the corner they share (convex for one is convex for the other)', () => {
  const pieces = wallLayout(empireOutline(cells([[0, 0], [1, 0], [2, 0], [1, -1], [0, 1], [1, 1]]))).pieces;
  const convex = pieces.flatMap((p) => [p.minus, p.plus]).filter((x) => x === 'convex').length;
  const concave = pieces.flatMap((p) => [p.minus, p.plus]).filter((x) => x === 'concave').length;
  eq(convex % 2 + concave % 2, 0);
  eq(convex - concave, 12); // a closed hex outline turns 360°: six more convex than concave corners, counted from both sides
});

/** Spawnpoint at 0,0 with `k` of its edges on the outline: the other 6 - k neighbors (in a row) are own tiles. */
const opening = (k) => {
  const tiles = cells(DIRS.slice(0, 6 - k));
  tiles.set('0,0', { type: 'spawnpoint' });
  return wallLayoutFor(tiles);
};
const gate0 = (gates) => gates[0].entry[0];
const near = (a, b, what = '') => {
  if (Math.abs(a - b) > 1e-6) throw new Error(`${what} expected ${b}, got ${a}`);
};

test('wallLayoutFor: no wall on the spawnpoint tile, one gate closes the opening', () => {
  for (let k = 1; k <= 4; k++) {
    const { pieces, gates } = opening(k);
    eq(pieces.some((p) => p.key === '0,0'), false);
    eq(gates.length, 1);
  }
  eq(wallLayoutFor(cells([[0, 0], [1, 0]])).gates.length, 0);
});

test('wallLayoutFor: a spawnpoint joined by a single edge is walled in, the gate is opposite the joined edge', () => {
  DIRS.forEach(([q, r]) => {
    const tiles = cells([[q, r]]);
    tiles.set('0,0', { type: 'spawnpoint' });
    const { pieces, gates } = wallLayoutFor(tiles);
    eq(pieces.length, 9);
    eq(pieces.filter((p) => p.key === '0,0').length, 4);
    eq(gates.length, 1);
    const door = hexToPixel(gates[0].entry[0].q, gates[0].entry[0].r, 1);
    const joined = hexToPixel(q, r, 1);
    near(door.x, -joined.x / 2, 'door x');
    near(door.y, -joined.y / 2, 'door y');
  });
});

test('wallLayoutFor: the gate of a walled-in spawnpoint avoids impassable terrain', () => {
  const [q, r] = DIRS[0];
  const tiles = cells([[q, r]]);
  tiles.set('0,0', { type: 'spawnpoint' });
  for (const type of ['lake', 'river', 'rock']) {
    const { gates } = wallLayoutFor(tiles, new Map([[`${-q},${-r}`, { type }]]));
    eq(gates.length, 1);
    const door = hexToPixel(gates[0].entry[0].q, gates[0].entry[0].r, 1);
    const joined = hexToPixel(q, r, 1);
    near((door.x * joined.x + door.y * joined.y) / (APOTHEM * 2 * APOTHEM), -0.5, 'next to the opposite edge');
  }
});

test('wallLayoutFor: no wall on the shore of a lake', () => {
  const tiles = cells([[0, 0]]);
  eq(wallLayoutFor(tiles, new Map([['1,0', { type: 'lake' }]])).pieces.length, 5);
  eq(wallLayoutFor(tiles, new Map([['1,0', { type: 'river' }]])).pieces.length, 6);
});

test('structureClaimsTap: the middle of a built tile, not its rim or an empty tile', () => {
  const tiles = new Map([['0,0', { type: 'castle' }]]);
  eq(structureClaimsTap({ x: 0, z: 0.4 }, tiles), true);
  eq(structureClaimsTap({ x: 0, z: 0.75 }, tiles), false);
  eq(structureClaimsTap({ x: 0, z: 0 }, new Map([['0,0', { type: 'empty' }]])), false);
});

test('wallLayoutFor: the gate spans any two corners of the spawnpoint tile', () => {
  const chords = [1, Math.sqrt(3), 2, Math.sqrt(3), 1];
  for (let k = 1; k <= 5; k++) {
    const { gates } = opening(k);
    eq(gates.length, 1);
    near(gates[0].chord, chords[k - 1], `${k} edges, chord`);
    near(gates[0].miter, 2 * Math.tan(((k - 3) * Math.PI) / 12), `${k} edges, miter`);
  }
});

test('wallLayoutFor: the walls next to the gate are mitered to it and clipped', () => {
  for (let k = 1; k <= 5; k++) {
    const joints = opening(k).pieces.flatMap((p) => [p.minus, p.plus].filter((j) => typeof j === 'number').map((j) => [p, j]));
    eq(joints.length, 2);
    for (const [piece, joint] of joints) {
      near(joint, Math.tan(((k - 3) * Math.PI) / 12), `${k} edges, joint`);
      eq(piece.clip, true);
    }
  }
});

test('wallLayoutFor: the way starts in the doorway, at the middle of the opening', () => {
  for (let k = 1; k <= 5; k++) {
    const { gates: [gate] } = opening(k);
    const [door] = gate.entry;
    const pixel = hexToPixel(door.q, door.r, 1);
    const onChord = new THREE.Vector3(0, 0, APOTHEM).applyMatrix4(wallMatrix(gate));
    near(pixel.x, onChord.x, `${k} edges, x`);
    near(pixel.y, onChord.z, `${k} edges, z`);
    if (k === 1) near(Math.hypot(pixel.x, pixel.y), APOTHEM, 'on the tile edge');
  }
});

test('drawnPath / critterHexPos: with a gate the first segment starts in the doorway, timing unchanged after it', () => {
  const path = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }];
  const { gates } = opening(1);
  const gated = new Map(gates.map((g) => [g.key, { entry: g.entry }]));
  const entry = pathEntry(path, gated);
  eq(drawnPath(path, gated).length, 4);
  eq(drawnPath(path, new Map()), path);
  near(critterHexPos(path, 0, entry).q, gate0(gates).q, 'start q');
  near(critterHexPos(path, 0.75, entry).q, 1.5, 'back on time after the turn at the second hex');
  near(critterHexPos(path, 1, entry).q, 2, 'end');
});

test('gate: its wall line ends where the wall lines of the neighbors end', () => {
  const spec = gateSpec('assets/3d/buildings/city_walls.glb');
  for (let k = 1; k <= 5; k++) {
    const { pieces, gates: [gate] } = opening(k);
    const inner = APOTHEM - spec.depth;
    const length = gateLength(gate, spec);
    const ends = [-1, 1].map((s) => new THREE.Vector3((s * length) / 2, 0, inner).applyMatrix4(wallMatrix(gate)));
    const wallEnds = pieces.flatMap((p) => [['minus', -1], ['plus', 1]]
      .filter(([side]) => typeof p[side] === 'number')
      .map(([side, s]) => new THREE.Vector3(s * (0.5 - p[side] * spec.depth), 0, inner).applyMatrix4(wallMatrix(p))));
    for (const end of wallEnds) near(Math.min(...ends.map((e) => e.distanceTo(end))), 0, `${k} edges`);
  }
});

test('stretchGate: posts move rigidly, the gatehouse keeps its size unless the opening is too short', () => {
  const spec = gateSpec('city_walls.glb');
  const xs = [-spec.length / 2 - 0.1, -spec.house, 0, spec.house, spec.length / 2];
  const fit = (length) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(xs.flatMap((x) => [x, 0, 0]), 3));
    const position = stretchGate(geometry, length, spec).getAttribute('position');
    return xs.map((_, i) => position.getX(i));
  };
  const long = fit(spec.length + 0.6);
  near(long[0], xs[0] - 0.3, 'left post');
  near(long[1], xs[1], 'gatehouse');
  near(long[4], xs[4] + 0.3, 'right post');
  const short = fit(spec.length - 0.4);
  near(short[4], xs[4] - 0.2, 'right post');
  eq(short[3] < xs[3] && short[3] > 0, true);
});

test('gateFlanks: fill from the gatehouse to the posts, none when the gatehouse reaches them', () => {
  const spec = gateSpec('palisade.glb');
  eq(gateFlanks(2 * spec.house - 0.05, spec).length, 0);
  eq(gateFlanks(2, spec).map((f) => Math.sign(f.offset)), [-1, 1]);
  eq(gateSpec('unknown_wall.glb'), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
