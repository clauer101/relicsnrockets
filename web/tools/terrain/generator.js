/**
 * Seeded world terrain generator. Pure module (browser and node).
 *
 * Only non-grass hexes are stored. Coordinates are the absolute axial world
 * coordinates of `hex_map`. See docs/WORLD_TERRAIN.md.
 */

import { DIRS, hexDisk, hexRing, hexDistance, hexToPixel } from '../../js/lib/hex.js';
import { waterVariant, deckEdges, LAND, LAKE, RIVER } from './autotile.js';

export const FORMAT_VERSION = 1;

export const DEFAULT_PARAMS = {
  seed: 1,
  radius: 60, // world radius in hexes; beyond it everything is grass
  spawnSpacing: 11, // fallback only; the designer passes empire_spawn_spacing from game.yaml
  spawnClear: 3, // grass disk around every spawn slot
  lakeDensity: 0.07,
  lakeMin: 3,
  lakeMax: 30,
  riverDensity: 0.7, // rivers per 1000 hexes
  meander: 0.4,
  tributaries: 0.4,
  bridgeSpacing: 7,
  forestDensity: 0.14,
  forestCluster: 4, // noise wavelength in hexes
  fieldDensity: 0.1,
  fieldCluster: 3,
  rockDensity: 0.04,
  rockSize: 0.5, // 0 = only single rocks, 1 = mostly large ones
};

/** Rock shapes (axial offsets), same shapes as models/footprints.py. */
export const ROCK_SHAPES = {
  rock_single_a: [[0, 0]],
  rock_single_b: [[0, 0]],
  rock_strip2: [[0, 0], [1, 0]],
  rock_triangle: [[0, 0], [1, 0], [0, 1]],
  rock_block4: [[0, 0], [1, 0], [0, 1], [1, 1]],
  rock_triangle5: [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1]],
};

export const FOREST_VARIANTS = ['forest_1', 'forest_2', 'forest_3'];
export const FIELD_VARIANTS = ['field_1', 'field_2', 'field_3'];

/** Rotate an axial offset by k * 60°, matching the model rotation. */
export function rotateOffset([q, r], k) {
  for (let i = 0; i < k; i++) [q, r] = [q + r, q === 0 ? 0 : -q];
  return [q, r];
}

const key = (q, r) => `${q},${r}`;
const nb = (q, r, d) => [q + DIRS[d][0], r + DIRS[d][1]];
const opposite = (d) => (d + 3) % 6;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise in [0, 1). */
export function valueNoise(seed) {
  const lattice = (x, y) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const smooth = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const tx = smooth(x - x0);
    const ty = smooth(y - y0);
    const a = lattice(x0, y0) + (lattice(x0 + 1, y0) - lattice(x0, y0)) * tx;
    const b = lattice(x0, y0 + 1) + (lattice(x0 + 1, y0 + 1) - lattice(x0, y0 + 1)) * tx;
    return a + (b - a) * ty;
  };
}

/** Spawn slots inside the world, in the order of models/hex.py spiral_slot. */
export function spawnSlots(radius, spacing, clear) {
  const slots = [{ q: 0, r: 0 }];
  for (let k = 1; (k * spacing) + clear <= radius; k++) {
    for (const h of hexRing(0, 0, k)) slots.push({ q: h.q * spacing, r: h.r * spacing });
  }
  return slots;
}

class Builder {
  constructor(params) {
    this.p = params;
    this.rnd = mulberry32(params.seed);
    this.cells = hexDisk(0, 0, params.radius);
    this.inWorld = new Set(this.cells.map((c) => key(c.q, c.r)));
    /** @type {Map<string, object>} non-grass cells */
    this.tiles = new Map();
    this.slots = spawnSlots(params.radius, params.spawnSpacing, params.spawnClear);
    this.clear = new Set();
    for (const s of this.slots) {
      for (const h of hexDisk(s.q, s.r, params.spawnClear)) this.clear.add(key(h.q, h.r));
    }
    this.rivers = [];
  }

  int(n) { return Math.floor(this.rnd() * n); }
  pick(list) { return list[this.int(list.length)]; }
  type(q, r) { return this.tiles.get(key(q, r))?.type; }
  isFree(q, r) {
    const k = key(q, r);
    return this.inWorld.has(k) && !this.tiles.has(k) && !this.clear.has(k);
  }

  // ── Lakes ────────────────────────────────────────────────
  lakes() {
    const { lakeDensity, lakeMin, lakeMax } = this.p;
    const target = Math.round(this.cells.length * lakeDensity);
    const max = Math.max(lakeMin, lakeMax);
    let placed = 0;
    for (let tries = 0; placed < target && tries < target * 4 + 50; tries++) {
      const start = this.pick(this.cells);
      const size = lakeMin + this.int(max - lakeMin + 1);
      const lake = new Map();
      const frontier = new Map();
      // A lake cell keeps one land hex to every other lake, so sizes stay within the limits.
      const fits = (q, r) => this.isFree(q, r)
        && DIRS.every((_, d) => {
          const [a, b] = nb(q, r, d);
          return lake.has(key(a, b)) || this.type(a, b) !== 'lake';
        });
      const add = (q, r) => {
        lake.set(key(q, r), { q, r });
        frontier.delete(key(q, r));
        for (let d = 0; d < 6; d++) {
          const [a, b] = nb(q, r, d);
          const k = key(a, b);
          if (lake.has(k) || !fits(a, b)) continue;
          const f = frontier.get(k) ?? { q: a, r: b, n: 0 };
          f.n++;
          frontier.set(k, f);
        }
      };
      if (!fits(start.q, start.r)) continue;
      add(start.q, start.r);
      while (lake.size < size && frontier.size) {
        const options = [...frontier.values()];
        const weights = options.map((f) => f.n ** 3); // compact shapes
        let x = this.rnd() * weights.reduce((s, w) => s + w, 0);
        let i = 0;
        while (x > weights[i]) x -= weights[i++];
        add(options[i].q, options[i].r);
      }
      if (lake.size < lakeMin) continue;
      for (const k of lake.keys()) this.tiles.set(k, { type: 'lake' });
      placed += lake.size;
    }
  }

  // ── Rivers ───────────────────────────────────────────────
  /**
   * Can the river continue to (q, r), entered in direction d? Returns
   * {end:false}, {end:true, lakeDir} for a mouth, or null if blocked.
   * A river never touches itself or another river except at its predecessor.
   */
  riverStep(q, r, d, prev, own) {
    if (!this.isFree(q, r)) return null;
    const lakeDirs = [];
    for (let i = 0; i < 6; i++) {
      const [a, b] = nb(q, r, i);
      const k = key(a, b);
      if (k === prev) continue;
      if (own.has(k) || this.type(a, b) === 'river') return null;
      if (this.type(a, b) === 'lake') lakeDirs.push(i);
    }
    if (!lakeDirs.length) return { end: false };
    const turn = (lakeDirs[0] - d + 6) % 6;
    if (lakeDirs.length > 1 || !(turn === 0 || turn === 1 || turn === 5)) return null;
    return { end: true, lakeDir: lakeDirs[0] };
  }

  /** Walk from a start cell; returns the path or null. `own` holds the cells used so far. */
  walk(start, dir, targetPoint, maxLen) {
    const path = [start];
    const own = new Set([key(start.q, start.r)]);
    let d = dir;
    let retries = 30;
    const dead = new Set(); // cells that led nowhere
    while (path.length < maxLen && path[path.length - 1].lakeDir === undefined) {
      const cur = path[path.length - 1];
      const options = [];
      for (const turn of [0, 1, 5]) {
        const nd = (d + turn) % 6;
        const [q, r] = nb(cur.q, cur.r, nd);
        if (!this.inWorld.has(key(q, r))) return { path, own, left: true };
        const step = this.riverStep(q, r, nd, key(cur.q, cur.r), own);
        if (!step || dead.has(key(q, r))) continue;
        const px = hexToPixel(q, r, 1);
        const dist = Math.hypot(px.x - targetPoint.x, px.y - targetPoint.y);
        const weight = (turn === 0 ? 1 - this.p.meander * 0.7 : this.p.meander + 0.05)
          * (this.lastDist === undefined || dist < this.lastDist ? 1 : 0.35);
        options.push({ q, r, nd, step, weight, dist });
      }
      if (!options.length) {
        if (path.length < 2 || retries-- <= 0) break;
        // Dead end: step back a few cells and try another way.
        for (let back = 1 + this.int(4); back > 0 && path.length > 1; back--) {
          const gone = path.pop();
          own.delete(key(gone.q, gone.r));
          dead.add(key(gone.q, gone.r));
        }
        const last = path[path.length - 1];
        delete last.to;
        d = last.from === undefined ? dir : opposite(last.from);
        this.lastDist = undefined;
        continue;
      }
      let x = this.rnd() * options.reduce((s, o) => s + o.weight, 0);
      let i = 0;
      while (x > options[i].weight) x -= options[i++].weight;
      const o = options[i];
      this.lastDist = o.dist;
      d = o.nd;
      const next = { q: o.q, r: o.r, from: opposite(d) };
      if (o.step.end) next.lakeDir = o.step.lakeDir;
      cur.to = d;
      path.push(next);
      own.add(key(o.q, o.r));
    }
    return { path, own, left: false };
  }

  commitRiver(path, id) {
    for (const c of path) {
      let mask = 0;
      if (c.from !== undefined) mask |= 1 << c.from;
      if (c.to !== undefined) mask |= 1 << c.to;
      const tile = { type: 'river', mask, river: id };
      if (c.lakeDir !== undefined) tile.lakeDir = c.lakeDir;
      this.tiles.set(key(c.q, c.r), tile);
    }
  }

  edgeTarget() {
    const a = this.rnd() * Math.PI * 2;
    const far = this.p.radius * 2;
    return { x: Math.cos(a) * far, y: Math.sin(a) * far };
  }

  /** A start cell: either a free source or the outflow of a lake. */
  riverStart() {
    const cell = this.pick(this.cells);
    if (this.type(cell.q, cell.r) === 'lake' && this.rnd() < 0.8) {
      const out = this.int(6);
      const [q, r] = nb(cell.q, cell.r, out);
      if (!this.isFree(q, r)) return null;
      const step = this.riverStep(q, r, out, null, new Set());
      // Exactly the lake we come from may touch the first cell.
      if (!step?.end || step.lakeDir !== opposite(out)) {
        const lakes = DIRS.map((_, i) => nb(q, r, i)).filter(([a, b]) => this.type(a, b) === 'lake');
        const river = DIRS.some((_, i) => this.type(...nb(q, r, i)) === 'river');
        if (lakes.length !== 1 || river) return null;
      }
      return { start: { q, r, lakeStart: opposite(out) }, dir: out };
    }
    const dir = this.int(6);
    if (!this.riverStep(cell.q, cell.r, dir, null, new Set())) return null;
    if (DIRS.some((_, i) => this.type(...nb(cell.q, cell.r, i)) === 'lake')) return null;
    return { start: { q: cell.q, r: cell.r }, dir };
  }

  riverRoute() {
    const want = Math.round((this.cells.length / 1000) * this.p.riverDensity);
    for (let tries = 0; this.rivers.length < want && tries < want * 60; tries++) {
      const s = this.riverStart();
      if (!s) continue;
      this.lastDist = undefined;
      const { path, left } = this.walk(s.start, s.dir, this.edgeTarget(), this.p.radius * 2);
      // lakeDir on the first cell marks a lake outflow (mouth), used like any mouth.
      if (s.start.lakeStart !== undefined) {
        if (path[0].to === undefined) continue;
        path[0].lakeDir = s.start.lakeStart;
      }
      const reachesEnd = left || path[path.length - 1].lakeDir !== undefined;
      if (path.length < (reachesEnd ? 4 : 10)) continue;
      const id = this.rivers.length;
      this.commitRiver(path, id);
      this.rivers.push(path);
    }
  }

  /** Grow side arms out of 120° bends, which turns them into Y forks. */
  tributaryRoute() {
    const count = Math.round(this.rivers.length * this.p.tributaries);
    const bends = [];
    for (const path of this.rivers) {
      for (const c of path) {
        if (c.from === undefined || c.to === undefined || c.lakeDir !== undefined) continue;
        const gap = (c.to - c.from + 6) % 6;
        if (gap === 2) bends.push({ c, third: (c.to + 2) % 6 });
        if (gap === 4) bends.push({ c, third: (c.from + 2) % 6 });
      }
    }
    let made = 0;
    for (let tries = 0; made < count && tries < count * 20 && bends.length; tries++) {
      const i = this.int(bends.length);
      const { c, third } = bends[i];
      const tile = this.tiles.get(key(c.q, c.r));
      if (tile?.type !== 'river') continue;
      const [q, r] = nb(c.q, c.r, third);
      const step = this.riverStep(q, r, third, key(c.q, c.r), new Set());
      if (!step || step.end) continue;
      this.lastDist = undefined;
      const { path } = this.walk({ q, r, from: opposite(third) }, third, this.edgeTarget(), 6 + this.int(this.p.radius));
      if (path.length < 4) continue;
      tile.mask |= 1 << third;
      this.commitRiver(path, tile.river);
      this.rivers.push(path);
      bends.splice(i, 1);
      made++;
    }
  }

  // ── Bridges ──────────────────────────────────────────────
  /** Bridge variant for a straight river cell whose deck neighbors are both free land, or null. */
  bridgeOptions(q, r) {
    const tile = this.tiles.get(key(q, r));
    if (tile?.type !== 'river' || tile.lakeDir !== undefined) return [];
    const rot = [0, 1, 2].find((k) => tile.mask === ((1 << k) | (1 << (k + 3))));
    if (rot === undefined) return [];
    return ['bridge_a', 'bridge_b'].filter((variant) => deckEdges(variant, rot).every((d) => {
      const [a, b] = nb(q, r, d);
      const t = this.type(a, b);
      return this.inWorld.has(key(a, b)) && t !== 'lake' && t !== 'river' && t !== 'bridge';
    })).map((variant) => ({ variant, rot }));
  }

  placeBridge(q, r) {
    const options = this.bridgeOptions(q, r);
    if (!options.length) return false;
    const { variant, rot } = this.pick(options);
    this.tiles.set(key(q, r), { type: 'bridge', variant, rot });
    return true;
  }

  bridges() {
    const spacing = Math.max(2, this.p.bridgeSpacing);
    for (const path of this.rivers) {
      let since = Math.floor(spacing / 2);
      for (const c of path) {
        since++;
        if (since >= spacing && this.placeBridge(c.q, c.r)) since = 0;
      }
    }
  }

  // ── Rocks, forest, fields ────────────────────────────────
  /** Cells that must stay land: both ends of every bridge deck. */
  deckNeighbors() {
    const out = new Set();
    for (const [k, t] of this.tiles) {
      if (t.type !== 'bridge') continue;
      const [q, r] = k.split(',').map(Number);
      for (const d of deckEdges(t.variant, t.rot)) out.add(key(...nb(q, r, d)));
    }
    return out;
  }

  rocks() {
    const reserved = this.deckNeighbors();
    const target = Math.round(this.cells.length * this.p.rockDensity);
    const names = Object.keys(ROCK_SHAPES);
    const size = this.p.rockSize;
    const weights = names.map((n) => {
      const cells = ROCK_SHAPES[n].length;
      return cells === 1 ? 1 - size * 0.8 : size / cells;
    });
    const total = weights.reduce((s, w) => s + w, 0);
    let placed = 0;
    for (let tries = 0; placed < target && tries < target * 8 + 50; tries++) {
      let x = this.rnd() * total;
      let i = 0;
      while (x > weights[i]) x -= weights[i++];
      const variant = names[i];
      const anchor = this.pick(this.cells);
      const rot = this.int(6);
      const cells = ROCK_SHAPES[variant].map((o) => {
        const [dq, dr] = rotateOffset(o, rot);
        return [anchor.q + dq, anchor.r + dr];
      });
      if (!cells.every(([q, r]) => this.isFree(q, r) && !reserved.has(key(q, r)))) continue;
      for (const [q, r] of cells) this.tiles.set(key(q, r), { type: 'rock', anchor: [anchor.q, anchor.r] });
      Object.assign(this.tiles.get(key(anchor.q, anchor.r)), { variant, rot });
      placed += cells.length;
    }
  }

  /** Fill the `density` share of the world with the highest noise values, which gives clusters. */
  cluster(type, variants, density, wavelength, seedOffset) {
    const noise = valueNoise(this.p.seed + seedOffset);
    const reserved = this.deckNeighbors(); // bridge heads stay open
    const free = this.cells.filter((c) => this.isFree(c.q, c.r) && !reserved.has(key(c.q, c.r))).map((c) => {
      const px = hexToPixel(c.q, c.r, 1);
      const s = 1.7 * Math.max(1, wavelength);
      const value = noise(px.x / s, px.y / s) * 0.75 + noise((px.x * 2.3) / s, (px.y * 2.3) / s) * 0.25;
      return { c, value };
    });
    free.sort((a, b) => b.value - a.value);
    for (const { c } of free.slice(0, Math.round(this.cells.length * density))) {
      this.tiles.set(key(c.q, c.r), { type, variant: this.pick(variants), rot: this.int(6) });
    }
  }

  // ── Reachability ─────────────────────────────────────────
  passable(k) {
    const t = this.tiles.get(k)?.type;
    return this.inWorld.has(k) && t !== 'lake' && t !== 'river' && t !== 'rock';
  }

  /** Walkable neighbors; a bridge only connects its two deck ends. */
  steps(q, r) {
    const tile = this.tiles.get(key(q, r));
    const dirs = tile?.type === 'bridge' ? deckEdges(tile.variant, tile.rot) : [0, 1, 2, 3, 4, 5];
    const out = [];
    for (const d of dirs) {
      const [a, b] = nb(q, r, d);
      const k = key(a, b);
      if (!this.passable(k)) continue;
      const other = this.tiles.get(k);
      if (other?.type === 'bridge' && !deckEdges(other.variant, other.rot).includes(opposite(d))) continue;
      out.push([a, b]);
    }
    return out;
  }

  reachable() {
    const seen = new Set([key(0, 0)]);
    const queue = [[0, 0]];
    for (let i = 0; i < queue.length; i++) {
      for (const [q, r] of this.steps(...queue[i])) {
        const k = key(q, r);
        if (seen.has(k)) continue;
        seen.add(k);
        queue.push([q, r]);
      }
    }
    return seen;
  }

  /** Cheapest set of changes that connects `goal` to the reached area (Dijkstra with small integer costs). */
  repairRoute(goal, reached) {
    const best = new Map([[key(goal.q, goal.r), { cost: 0, q: goal.q, r: goal.r, prev: null }]]);
    const buckets = [[best.get(key(goal.q, goal.r))]];
    for (let cost = 0; cost < buckets.length; cost++) {
      for (let i = 0; i < (buckets[cost]?.length ?? 0); i++) {
        const node = buckets[cost][i];
        if (node.cost !== cost) continue;
        const k = key(node.q, node.r);
        if (reached.has(k)) {
          const route = [];
          for (let n = node; n; n = n.prev) route.push(n);
          return route;
        }
        const tile = this.tiles.get(k);
        for (let d = 0; d < 6; d++) {
          if (tile?.type === 'bridge' && !deckEdges(tile.variant, tile.rot).includes(d)) continue;
          const [q, r] = nb(node.q, node.r, d);
          const nk = key(q, r);
          if (!this.inWorld.has(nk)) continue;
          const t = this.tiles.get(nk);
          let step = 0;
          if (t?.type === 'rock') step = 5;
          else if (t?.type === 'lake') step = 12;
          else if (t?.type === 'river') step = this.bridgeOptions(q, r).some((o) => deckEdges(o.variant, o.rot).includes(opposite(d))) ? 2 : 30;
          else if (t?.type === 'bridge' && !deckEdges(t.variant, t.rot).includes(opposite(d))) continue;
          const total = cost + step;
          if (best.has(nk) && best.get(nk).cost <= total) continue;
          const next = { cost: total, q, r, prev: node, dir: d };
          best.set(nk, next);
          (buckets[total] ??= []).push(next);
        }
      }
    }
    return null;
  }

  removeRock(anchor) {
    for (const [k, t] of this.tiles) {
      if (t.type === 'rock' && t.anchor[0] === anchor[0] && t.anchor[1] === anchor[1]) this.tiles.delete(k);
    }
  }

  removeRiver(id) {
    for (const [k, t] of this.tiles) {
      if (t.type === 'river' && t.river === id) this.tiles.delete(k);
    }
    // Bridges of that river lose their water.
    for (const c of this.rivers.filter((p) => this.riverIds.get(p) === id).flat()) {
      if (this.type(c.q, c.r) === 'bridge') this.tiles.delete(key(c.q, c.r));
    }
  }

  repair() {
    let repairs = 0;
    this.riverIds = new Map();
    for (const path of this.rivers) {
      const t = this.tiles.get(key(path[1].q, path[1].r));
      if (t?.river !== undefined) this.riverIds.set(path, t.river);
      else {
        const other = path.map((c) => this.tiles.get(key(c.q, c.r))).find((x) => x?.river !== undefined);
        if (other) this.riverIds.set(path, other.river);
      }
    }
    let reached = this.reachable();
    for (const slot of this.slots) {
      for (let attempt = 0; attempt < 4 && !reached.has(key(slot.q, slot.r)); attempt++) {
        const route = this.repairRoute(slot, reached);
        if (!route) break;
        for (const node of route) {
          const tile = this.tiles.get(key(node.q, node.r));
          if (tile?.type === 'rock') this.removeRock(tile.anchor);
          else if (tile?.type === 'lake') this.tiles.delete(key(node.q, node.r));
          else if (tile?.type === 'river') {
            const option = this.bridgeOptions(node.q, node.r)
              .find((o) => node.dir !== undefined && deckEdges(o.variant, o.rot).includes(opposite(node.dir)));
            if (option) this.tiles.set(key(node.q, node.r), { type: 'bridge', ...option });
            else this.removeRiver(tile.river);
          } else continue;
          repairs++;
        }
        reached = this.reachable();
      }
    }
    return { repairs, unreachable: this.slots.filter((s) => !reached.has(key(s.q, s.r))).length };
  }

  // ── Variants ─────────────────────────────────────────────
  /** Turn water cells into {type, variant, rot}. Mouths without a lake become plain river cells. */
  resolveWater() {
    for (const [k, t] of this.tiles) {
      if (t.type !== 'river' || t.lakeDir === undefined) continue;
      const [q, r] = k.split(',').map(Number);
      if (this.type(...nb(q, r, t.lakeDir)) !== 'lake') delete t.lakeDir;
    }
    const resolved = [];
    for (const [k, t] of this.tiles) {
      if (t.type !== 'river' && t.type !== 'lake') continue;
      const [q, r] = k.split(',').map(Number);
      const states = DIRS.map((_, d) => {
        if (t.type === 'river') {
          if (t.lakeDir === d) return LAKE;
          return t.mask & (1 << d) ? RIVER : LAND;
        }
        const n = this.tiles.get(key(...nb(q, r, d)));
        const open = n?.type === 'lake' || (n?.type === 'river' && n.lakeDir === opposite(d));
        return open ? LAKE : LAND;
      });
      const found = waterVariant(states);
      if (!found) throw new Error(`no water model for ${states.join('')} at ${k}`);
      resolved.push([k, { type: t.type, ...found }]);
    }
    for (const [k, t] of resolved) this.tiles.set(k, t);
  }
}

/**
 * @returns {{params:object, tiles:Map<string,object>, slots:{q:number,r:number}[], repairs:number, unreachable:number}}
 */
export function generate(input = {}) {
  const params = { ...DEFAULT_PARAMS, ...input };
  const b = new Builder(params);
  b.lakes();
  b.riverRoute();
  b.tributaryRoute();
  b.bridges();
  b.rocks();
  b.cluster('forest', FOREST_VARIANTS, params.forestDensity, params.forestCluster, 101);
  b.cluster('field', FIELD_VARIANTS, params.fieldDensity, params.fieldCluster, 202);
  const { repairs, unreachable } = b.repair();
  b.resolveWater();
  return { params, tiles: b.tiles, slots: b.slots, repairs, unreachable };
}

/** Terrain file content (only non-grass hexes). */
export function serialize(world) {
  const tiles = [...world.tiles].map(([k, t]) => {
    const [q, r] = k.split(',').map(Number);
    return { q, r, ...t };
  });
  tiles.sort((a, b) => a.q - b.q || a.r - b.r);
  return { version: FORMAT_VERSION, params: world.params, tiles };
}

export function deserialize(data) {
  if (data?.version !== FORMAT_VERSION || !Array.isArray(data.tiles)) throw new Error('not a terrain file');
  const params = { ...DEFAULT_PARAMS, ...data.params };
  const tiles = new Map(data.tiles.map(({ q, r, ...t }) => [key(q, r), t]));
  return { params, tiles, slots: spawnSlots(params.radius, params.spawnSpacing, params.spawnClear), repairs: 0, unreachable: 0 };
}

const BUILDABLE = new Set([undefined, 'field']);

/** Shares per terrain type and the buildable share around each spawn slot. */
export function statistics(world, slotRadius = 5) {
  const total = hexDisk(0, 0, world.params.radius).length;
  const counts = { lake: 0, river: 0, bridge: 0, forest: 0, field: 0, rock: 0 };
  for (const t of world.tiles.values()) counts[t.type]++;
  counts.grass = total - world.tiles.size;
  const around = world.slots.map((s) => {
    const disk = hexDisk(s.q, s.r, slotRadius).filter((h) => hexDistance(h, { q: 0, r: 0 }) <= world.params.radius);
    return disk.filter((h) => BUILDABLE.has(world.tiles.get(key(h.q, h.r))?.type)).length / disk.length;
  });
  return {
    total,
    counts,
    buildableMin: Math.min(...around),
    buildableAvg: around.reduce((s, v) => s + v, 0) / around.length,
  };
}
