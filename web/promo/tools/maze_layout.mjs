/**
 * Mazes for the promo maps: the critter path follows a drawn curve (arcs, hairpins, a spiral around the
 * castle hill), the empire grows around it with an organic outline.
 *
 * The path is what the server's search finds (map_tools.mjs findPath): every other way is blocked by a
 * tower, a building or land that is not owned. Clearings stay open only where they are no shortcut.
 */

import { DIRS, hexDisk, hexDistance, hexKey, hexNeighbors, parseKey } from '../../js/lib/hex.js';
import { dirBetween, keyOf, pos, random, rasterize } from './land.mjs';
import { findPath } from './map_tools.mjs';

/** Steps a path may go straight on. */
export const MAX_STRAIGHT = 4;

const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Hexes of the maze path from the gate to the hex in front of the base.
 * @param {[number, number][]} points  curve from the gate to the base (world units)
 * @param {{q:number, r:number}} end  hex in front of the base entrance
 * @param {Set<string>} [keepOff]  hexes a sidestep must not use (around the base)
 */
export function mazePath(points, end, keepOff = new Set()) {
  const cells = rasterize([...points, pos(end)]);
  const bad = touching(cells);
  if (bad) throw new Error(`maze lanes touch at step ${bad[0]} and ${bad[1]} (${pos(cells[bad[0]]).map((v) => v.toFixed(1))})`);
  return loosen(cells, keepOff);
}

/** Steps [i, j] at which two lanes of the path touch, or null. */
function touching(cells) {
  const at = new Map(cells.map((c, i) => [keyOf(c), i]));
  for (const [i, c] of cells.entries()) {
    if (at.get(keyOf(c)) !== i) return [i, at.get(keyOf(c))];
    for (const n of hexNeighbors(c.q, c.r)) {
      const j = at.get(keyOf(n));
      if (j !== undefined && Math.abs(j - i) > 1) return [i, j];
    }
  }
  return null;
}

/** Longest straight stretch: [first step, length in steps]. */
function longestStraight(cells) {
  const dirs = cells.slice(1).map((c, i) => dirBetween(cells[i], c));
  let best = [0, 1];
  let from = 0;
  for (let i = 1; i <= dirs.length; i++) {
    if (dirs[i] === dirs[from]) continue;
    if (i - from > best[1]) best = [from, i - from];
    from = i;
  }
  return best;
}

/** Break up straight stretches: a sidestep of two hexes in the middle, to the side with more room. */
function loosen(cells, keepOff) {
  const given = new Set();
  for (;;) {
    const [from, length] = longestStraight(cells);
    if (length <= MAX_STRAIGHT || given.has(from)) return cells;
    const d = dirBetween(cells[from], cells[from + 1]);
    let best = null;
    for (const side of [1, 5]) {
      for (let i = from + 1; i + 2 < from + length; i++) {
        const step = (h, dir) => ({ q: h.q + DIRS[dir % 6][0], r: h.r + DIRS[dir % 6][1] });
        const a = step(cells[i], d + side);
        const b = step(a, d);
        const next = [...cells.slice(0, i + 1), a, b, ...cells.slice(i + 2)];
        if (touching(next) || keepOff.has(keyOf(a)) || keepOff.has(keyOf(b))) continue;
        const room = Math.min(...next.map((c, j) => (Math.abs(j - i - 1) > 6 ? hexDistance(c, a) : 9)));
        const score = Math.min(room, 4) - Math.abs(i + 1 - (from + length / 2)) * 0.5;
        if (!best || score > best.score) best = { score, next };
      }
    }
    if (best) cells = best.next;
    else given.add(from);
  }
}

/** Shape figures of a path: turns, longest straight, longest stretch beside a parallel lane. */
export function pathStats(path) {
  const dirs = path.slice(1).map((c, i) => dirBetween(path[i], c));
  const straight = longestStraight(path)[1];
  const at = new Map(path.map((c, i) => [keyOf(c), i]));
  // lanes with exactly one hex between them that keep running side by side
  let parallel = 0;
  let side = 0;
  for (let i = 0; i < path.length; i++) {
    const beside = hexDisk(path[i].q, path[i].r, 2).some((h) => {
      const j = at.get(keyOf(h));
      return j !== undefined && Math.abs(j - i) > 6;
    });
    side = beside ? side + 1 : 0;
    parallel = Math.max(parallel, side);
  }
  return { steps: path.length - 1, turns: dirs.filter((d, i) => i && d !== dirs[i - 1]).length, straight, parallel };
}

/**
 * The empire's hexes around the path: everything within `margin` of it, rounded off, without holes.
 * @param {{path:object[], base:object[], extra?:{at:number[], r:number}[], blocked:(h:object)=>boolean,
 *   outside?:(h:object)=>boolean, seed:number, margin?:number}} o
 *   extra: discs for building quarters; blocked: water and rock; outside: hexes that must stay unowned
 */
export function territory({ path, base, extra = [], blocked, outside = () => false, seed, margin = 2.3 }) {
  const rnd = random(seed);
  const bumps = path.map(() => margin + (rnd() - 0.5) * 1.6);
  // neighboring steps get similar widths: a flowing outline, not a frayed one
  const width = bumps.map((_, i) => {
    const near = bumps.slice(Math.max(0, i - 2), i + 3);
    return near.reduce((s, v) => s + v, 0) / near.length;
  });
  const own = new Set();
  const consider = new Map();
  for (const c of [...path, ...base]) for (const h of hexDisk(c.q, c.r, 5)) consider.set(keyOf(h), h);
  for (const { at, r } of extra) {
    for (const h of [...consider.values()].concat(hexDisk(...Object.values(nearest(at)), Math.ceil(r / 1.5) + 1))) {
      if (dist2(pos(h), at) <= r) own.add(keyOf(h));
      consider.set(keyOf(h), h);
    }
  }
  for (const h of consider.values()) {
    const p = pos(h);
    if (path.some((c, i) => dist2(pos(c), p) <= width[i]) || base.some((c) => dist2(pos(c), p) <= margin + 0.6)) own.add(keyOf(h));
  }
  const must = new Set(path.flatMap((c) => [c, ...hexNeighbors(c.q, c.r)]).map(keyOf));
  const allowed = (k) => { const h = parseKey(k); return !blocked(h) && !outside(h); };
  for (const k of [...own]) if (!allowed(k)) own.delete(k);
  const count = (k) => { const { q, r } = parseKey(k); return hexNeighbors(q, r).filter((n) => own.has(keyOf(n))).length; };
  for (let pass = 0; pass < 3; pass++) {
    for (const h of consider.values()) {
      const k = keyOf(h);
      if (!own.has(k) && allowed(k) && count(k) >= 4) own.add(k);
    }
    for (const k of [...own]) if (!must.has(k) && count(k) <= 2) own.delete(k);
  }
  fillHoles(own, allowed);
  return own;
}

const nearest = ([x, z]) => {
  const q = Math.round(x / 1.5);
  return { q, r: Math.round(z / Math.sqrt(3) - q / 2) };
};

/** Give the empire every hex it encloses (a hole would be walled in), except lakes. */
function fillHoles(own, allowed) {
  const cells = [...own].map(parseKey);
  const reach = Math.max(...cells.map((c) => hexDistance(c, { q: 0, r: 0 }))) + 2;
  const seen = new Set([hexKey(reach, 0)]);
  const queue = [{ q: reach, r: 0 }];
  for (const c of queue) {
    for (const n of hexNeighbors(c.q, c.r)) {
      const k = keyOf(n);
      if (seen.has(k) || own.has(k) || hexDistance(n, { q: 0, r: 0 }) > reach) continue;
      seen.add(k);
      queue.push(n);
    }
  }
  for (const h of hexDisk(0, 0, reach)) {
    const k = keyOf(h);
    if (!seen.has(k) && !own.has(k) && allowed(k)) own.add(k);
  }
}

/** Whether the search still finds exactly this path. */
export function pathHolds(tiles, path) {
  const found = findPath(tiles);
  return !!found && found.length === path.length && found.every(([q, r], i) => q === path[i].q && r === path[i].r);
}

/** How sharply the path bends around step i (0 = straight): towers gather at the bends. */
export function bendAt(path, i) {
  const a = path[Math.max(0, i - 3)];
  const b = path[Math.min(path.length - 1, i + 3)];
  const c = path[i];
  const u = pos(c).map((v, k) => v - pos(a)[k]);
  const w = pos(b).map((v, k) => v - pos(c)[k]);
  const n = Math.hypot(...u) * Math.hypot(...w) || 1;
  return 1 - (u[0] * w[0] + u[1] * w[1]) / n;
}

export { DIRS };
