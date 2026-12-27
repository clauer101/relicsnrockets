/**
 * Directed landscapes for the promo maps: lakes, rivers, bridges, hills, rocks, forest and fields placed
 * by hand (in world units, x = east, z = south) instead of by chance. Uses the tile models, water tiling
 * and terrace rules of the game's own generator (web/tools/terrain), so the result is ordinary season terrain.
 */

import { DIRS, hexDisk, hexKey, hexNeighbors, hexToPixel, parseKey, pixelToHex } from '../../js/lib/hex.js';
import { FIELD_VARIANTS, FOREST_VARIANTS, FORMAT_VERSION, ROCK_SHAPES, rotateOffset, valueNoise } from '../../tools/terrain/generator.js';
import { LAKE, LAND, RIVER, deckEdges, waterVariant } from '../../tools/terrain/autotile.js';
import { clearSlopes } from '../../tools/terrain/terraces.js';

export const keyOf = (h) => hexKey(h.q, h.r);
export const pos = (h) => { const p = hexToPixel(h.q, h.r, 1); return [p.x, p.y]; };
export const hexAt = ([x, z]) => pixelToHex(x, z, 1);
const opposite = (d) => (d + 3) % 6;
export const dirBetween = (a, b) => DIRS.findIndex(([dq, dr]) => a.q + dq === b.q && a.r + dr === b.r);

export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Points on a Catmull-Rom spline through `points` ([x, z]), `step` world units apart at most. */
export function spline(points, step = 0.1) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(points.length - 1, i + 2)]];
    const n = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < n; k++) {
      const u = k / n;
      out.push([0, 1].map((c) => 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * u + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * u * u
        + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * u ** 3)));
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/**
 * The hexes a curve runs through, as a walk without sharp turns: a hex only ever touches the one before
 * and the one after it (locally), as a river or a critter path needs it.
 */
export function rasterize(points) {
  const cells = [];
  for (const p of spline(points)) {
    const h = hexAt(p);
    const last = cells[cells.length - 1];
    if (!last || last.q !== h.q || last.r !== h.r) cells.push(h);
  }
  for (let i = 1; i < cells.length - 1;) {
    if (dirBetween(cells[i - 1], cells[i + 1]) >= 0 || keyOf(cells[i - 1]) === keyOf(cells[i + 1])) {
      cells.splice(i, keyOf(cells[i - 1]) === keyOf(cells[i + 1]) ? 2 : 1);
      i = Math.max(1, i - 1);
    } else i++;
  }
  return cells;
}

export class Land {
  constructor({ seed = 1, radius = 60 } = {}) {
    this.seed = seed;
    this.radius = radius;
    this.rnd = random(seed);
    this.cells = hexDisk(0, 0, radius);
    this.inWorld = new Set(this.cells.map(keyOf));
    /** @type {Map<string, object>} non-grass hexes */
    this.tiles = new Map();
    /** Hexes that stay grass (roads, the empire's front yard). */
    this.open = new Set();
    /** Hexes the empire buys later: forest and fields may stand there (buying clears them), nothing else. */
    this.later = new Set();
    /** @type {Map<string, number>} raised hexes → floor (1, 2) */
    this.floors = new Map();
  }

  /** Free for forest and fields. */
  arable(h) { const k = keyOf(h); return this.inWorld.has(k) && !this.tiles.has(k) && (!this.open.has(k) || this.later.has(k)); }
  type(h) { return this.tiles.get(keyOf(h))?.type; }
  free(h) { const k = keyOf(h); return this.inWorld.has(k) && !this.tiles.has(k) && !this.open.has(k); }
  pick(list) { return list[Math.floor(this.rnd() * list.length)]; }

  /** Lake of `size` hexes: grows from the center toward the nearest hexes of a stretched, slightly ragged ellipse. */
  lake({ at, size, stretch = [1, 1], angle = 0, rough = 0.25 }) {
    const noise = valueNoise(this.seed + Math.round(at[0] * 7 + at[1] * 13) + 5000);
    const [ca, sa] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
    const cost = (h) => {
      const [x, z] = pos(h);
      const [dx, dz] = [x - at[0], z - at[1]];
      const d = Math.hypot((dx * ca + dz * sa) / stretch[0], (dz * ca - dx * sa) / stretch[1]);
      return d * (1 + rough * (noise(x / 2.2 + 50, z / 2.2 + 50) - 0.5) * 2);
    };
    const lake = new Map();
    const frontier = new Map([[keyOf(hexAt(at)), hexAt(at)]]);
    while (lake.size < size && frontier.size) {
      const next = [...frontier.values()].reduce((a, b) => (cost(b) < cost(a) ? b : a));
      frontier.delete(keyOf(next));
      lake.set(keyOf(next), next);
      for (const n of hexNeighbors(next.q, next.r)) if (!lake.has(keyOf(n)) && this.free(n)) frontier.set(keyOf(n), n);
    }
    for (const k of lake.keys()) this.tiles.set(k, { type: 'lake' });
    return [...lake.values()];
  }

  /**
   * River along a curve. It starts or ends in a lake where the curve does (the lake end is cut at the shore);
   * `bridges`: points [x, z]; the nearest straight stretch gets a deck.
   * @returns {{cells:object[], bridges:{q:number, r:number, ends:object[]}[]}}
   */
  river({ points, bridges = [] }) {
    let cells = rasterize(points).filter((c) => this.inWorld.has(keyOf(c)));
    const lakeAt = (c) => this.type(c) === 'lake';
    let first;
    let last;
    if (lakeAt(cells[0])) {
      const i = cells.findIndex((c) => !lakeAt(c));
      first = cells[i - 1];
      cells = cells.slice(i);
    }
    const end = cells.findIndex(lakeAt);
    if (end > 0) {
      last = cells[end];
      cells = cells.slice(0, end);
    }
    const id = (this._rivers = (this._rivers ?? 0) + 1);
    cells.forEach((c, i) => {
      if (this.tiles.has(keyOf(c))) throw new Error(`river ${id} crosses ${this.type(c)} at ${keyOf(c)}`);
      const [before, after] = [cells[i - 1] ?? first, cells[i + 1] ?? last];
      const tile = { type: 'river', states: [0, 0, 0, 0, 0, 0] };
      for (const n of [before, after]) {
        if (n) tile.states[dirBetween(c, n)] = n === first || n === last ? LAKE : RIVER;
      }
      if (!before || !after) { // leaves the world: runs on straight
        const n = before ?? after;
        const d = opposite(dirBetween(c, n));
        if (!this.inWorld.has(hexKey(c.q + DIRS[d][0], c.r + DIRS[d][1]))) tile.states[d] = RIVER;
      }
      this.tiles.set(keyOf(c), tile);
    });
    const decks = bridges.map((point) => this._bridge(cells, point));
    return { cells, bridges: decks };
  }

  _bridge(cells, [x, z]) {
    const found = [];
    for (const c of cells) {
      const { states } = this.tiles.get(keyOf(c));
      const rot = [0, 1, 2].find((k) => states.join('') === [0, 1, 2, 3, 4, 5].map((d) => (d % 3 === k ? RIVER : LAND)).join(''));
      if (rot === undefined) continue;
      for (const variant of ['bridge_a', 'bridge_b']) {
        const ends = deckEdges(variant, rot).map((d) => ({ q: c.q + DIRS[d][0], r: c.r + DIRS[d][1] }));
        if (ends.some((h) => ['lake', 'river', 'bridge'].includes(this.type(h)))) continue;
        const [cx, cz] = pos(c);
        // The deck should lead north-south, toward the gate
        const [ax, az] = pos(ends[0]);
        const [bx, bz] = pos(ends[1]);
        const slant = Math.abs(ax - bx) / Math.hypot(ax - bx, az - bz);
        found.push({ c, variant, rot, ends, score: Math.hypot(cx - x, cz - z) + slant * 1.5 });
      }
    }
    if (!found.length) throw new Error(`no straight stretch for a bridge near ${x}, ${z}`);
    const { c, variant, rot, ends } = found.reduce((a, b) => (b.score < a.score ? b : a));
    this.tiles.set(keyOf(c), { type: 'bridge', variant, rot });
    for (const h of ends) this.open.add(keyOf(h));
    return { ...c, ends };
  }

  /**
   * Raise land. `height(x, z, noise)` returns the wanted floor (0-2); water stays at sea level, and a
   * floor is only kept where it is at least a hex and its neighbors wide. `fixed(h)`: floor of a hex that is
   * set by hand (a fraction is allowed), undefined elsewhere.
   */
  raise(height, fixed = () => undefined) {
    const noise = valueNoise(this.seed + 303);
    const water = new Set([...this.tiles].filter(([, t]) => ['lake', 'river', 'bridge'].includes(t.type)).map(([k]) => k));
    const raw = new Map(this.cells.map((c) => {
      const [x, z] = pos(c);
      return [keyOf(c), water.has(keyOf(c)) ? 0 : Math.max(0, Math.min(2, Math.round(height(x, z, noise))))];
    }));
    for (const floor of [1, 2]) {
      for (const c of this.cells) {
        const block = [c, ...hexNeighbors(c.q, c.r)].map(keyOf).filter((k) => raw.has(k));
        if (block.every((k) => raw.get(k) >= floor)) for (const k of block) this.floors.set(k, floor);
      }
    }
    for (const c of this.cells) {
      const floor = fixed(c);
      if (floor !== undefined) this.floors.set(keyOf(c), floor);
    }
  }

  /** Slopes: the upper side of every step (rule of buildTerraces). */
  slopes() {
    const floor = (h) => this.floors.get(keyOf(h)) ?? 0;
    return this.cells.filter((c) => floor(c) > 0
      && hexNeighbors(c.q, c.r).some((n) => this.inWorld.has(keyOf(n)) && floor(n) < floor(c)));
  }

  /** Rock groups, large ones first: `share(x, z, floor)` = wanted share of rock there (0-1). */
  rocks(share) {
    const steep = new Set(this.slopes().map(keyOf));
    const names = Object.keys(ROCK_SHAPES).sort((a, b) => ROCK_SHAPES[b].length - ROCK_SHAPES[a].length);
    const wanted = new Set(this.cells.filter((c) => {
      const [x, z] = pos(c);
      return this.free(c) && !steep.has(keyOf(c)) && this.rnd() < share(x, z, this.floors.get(keyOf(c)) ?? 0);
    }).map(keyOf));
    const level = (h) => this.floors.get(keyOf(h)) ?? 0;
    for (const k of [...wanted].sort(() => this.rnd() - 0.5)) {
      const anchor = parseKey(k);
      for (const variant of names) {
        const turns = [0, 1, 2, 3, 4, 5].sort(() => this.rnd() - 0.5);
        const rot = turns.find((t) => ROCK_SHAPES[variant].every((o) => {
          const [dq, dr] = rotateOffset(o, t);
          const h = { q: anchor.q + dq, r: anchor.r + dr };
          return this.free(h) && !steep.has(keyOf(h)) && level(h) === level(anchor);
        }));
        // Now and then a smaller group, so the massif does not look like one stamp
        if (rot === undefined || (ROCK_SHAPES[variant].length > 1 && this.rnd() < 0.15)) continue;
        for (const o of ROCK_SHAPES[variant]) {
          const [dq, dr] = rotateOffset(o, rot);
          this.tiles.set(hexKey(anchor.q + dq, anchor.r + dr), { type: 'rock', anchor: [anchor.q, anchor.r] });
        }
        Object.assign(this.tiles.get(k), { variant, rot });
        break;
      }
    }
  }

  /** Forest where smooth noise is above 1 - share(x, z). */
  forest(share, wavelength = 4) {
    const noise = valueNoise(this.seed + 101);
    const s = 1.7 * wavelength;
    for (const c of this.cells) {
      if (!this.arable(c)) continue;
      const [x, z] = pos(c);
      const v = noise(x / s + 40, z / s + 40) * 0.7 + noise((x * 2.3) / s + 90, (z * 2.3) / s + 90) * 0.3;
      if (v > 1 - share(x, z)) this.tiles.set(keyOf(c), { type: 'forest', variant: this.pick(FOREST_VARIANTS), rot: Math.floor(this.rnd() * 6) });
    }
  }

  /** Farmland: patches of `size` hexes that grow around a point, all furrows of a patch in one direction. */
  farmland(patches) {
    for (const { at, size, variant = this.pick(FIELD_VARIANTS), rot = Math.floor(this.rnd() * 6), stretch = [1, 1] } of patches) {
      const start = hexAt(at);
      const near = hexDisk(start.q, start.r, 7).filter((h) => this.arable(h)).map((h) => {
        const [x, z] = pos(h);
        return { h, d: Math.hypot((x - at[0]) / stretch[0], (z - at[1]) / stretch[1]) + this.rnd() * 0.8 };
      }).sort((a, b) => a.d - b.d);
      for (const { h } of near.slice(0, size)) this.tiles.set(keyOf(h), { type: 'field', variant, rot });
    }
  }

  /** Season terrain as GET /api/map/terrain answers it. */
  terrain({ amplitude }) {
    const slopes = this.slopes().map((c) => [c.q, c.r]);
    const tiles = [...clearSlopes(this.tiles, slopes)].map(([k, t]) => {
      const { q, r } = parseKey(k);
      if (t.type === 'lake') {
        const states = DIRS.map(([dq, dr], d) => {
          const n = this.tiles.get(hexKey(q + dq, r + dr));
          return n?.type === 'lake' || (n?.type === 'river' && n.states[opposite(d)] === LAKE) ? LAKE : LAND;
        });
        return { q, r, type: 'lake', ...this._water(states, k) };
      }
      if (t.type === 'river') return { q, r, type: 'river', ...this._water(t.states, k) };
      return { q, r, ...t };
    });
    return {
      version: FORMAT_VERSION,
      seed: this.seed,
      params: { seed: this.seed, radius: this.radius },
      height: { style: 'terraces', amplitude },
      slopes_buildable: true,
      tiles: tiles.sort((a, b) => a.q - b.q || a.r - b.r),
      terraces: {
        levels: [...this.floors].filter(([, f]) => f > 0).map(([k, f]) => { const { q, r } = parseKey(k); return [q, r, f]; }),
        slopes,
      },
    };
  }

  _water(states, k) {
    const found = waterVariant(states);
    if (!found) throw new Error(`no water model for ${states.join('')} at ${k}`);
    return found;
  }
}
