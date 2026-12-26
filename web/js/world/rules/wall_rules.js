import { hexCorners, hexKey, hexToPixel, parseKey, pixelToHex } from '../../lib/hex.js';
import { empireOutline } from '../../lib/fog_geometry.js';

/**
 * Pure rules for walls (buildings with `placement: border`).
 *
 * Walls have no tile: one wall level at a time stands on the outline of the empire,
 * and a successor (`builds_on`) replaces its predecessor.
 */

/** Whether a catalog entry is a wall. */
export function isWall(entry) {
  return entry?.placement === 'border';
}

/**
 * The wall level to draw on the empire's outline: the one under construction (it replaces its
 * predecessor, shown translucent until done); otherwise the highest completed one.
 * @param {{buildings?:Object<string, number>}|null} summary  remaining effort per started building
 * @param {Object<string, {placement?:string, builds_on?:string[]}>} catalog
 * @returns {{iid:string, underConstruction:boolean}|null}
 */
export function currentWall(summary, catalog) {
  const started = Object.entries(summary?.buildings || {}).filter(([iid]) => isWall(catalog?.[iid]));
  const pick = (remainingOf) => {
    const iids = started.filter(([, remaining]) => remainingOf(remaining)).map(([iid]) => iid);
    const replaced = new Set(iids.flatMap((iid) => catalog[iid].builds_on || []));
    return iids.find((iid) => !replaced.has(iid)) ?? null;
  };
  const building = pick((remaining) => remaining > 0);
  if (building) return { iid: building, underConstruction: true };
  const done = pick((remaining) => remaining <= 0);
  return done ? { iid: done, underConstruction: false } : null;
}

const CORNERS = hexCorners(0, 0, 1);
const EPS = 1e-6;
/** Distance from a hex center to its edges (hex radius 1). */
const APOTHEM = Math.sqrt(3) / 2;

/** Integer key: coordinates of the same vertex differ by float noise, and toFixed would print -0.000 apart from 0.000. */
const vertexKey = (p) => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`;
const cross = (u, v) => u.x * v.y - u.y * v.x;
const dir = (e) => ({ x: e.b.x - e.a.x, y: e.b.y - e.a.y });

/** How the outline turns where an edge ends: toward the empire (convex), away from it (concave) or not at all. */
function turn(from, to) {
  const c = cross(dir(from), dir(to));
  return c > EPS ? 'convex' : c < -EPS ? 'concave' : 'straight';
}

/** Where the model's ends need no clipping. 'straight' only happens next to a missing edge. */
const needsClip = (end) => end !== 'convex' && end !== 'straight';

/** An outline edge with its corner points, walked with the empire on its left. */
function outlineEdge({ key, corner, facing }) {
  const { q, r } = parseKey(key);
  const c = hexToPixel(q, r, 1);
  let a = { x: c.x + CORNERS[corner].x, y: c.y + CORNERS[corner].y };
  const n = CORNERS[(corner + 1) % 6];
  let b = { x: c.x + n.x, y: c.y + n.y };
  if (cross({ x: b.x - a.x, y: b.y - a.y }, { x: c.x - a.x, y: c.y - a.y }) < 0) [a, b] = [b, a];
  return { key, corner, facing, c, a, b };
}

/** Miter slope of the joint where direction `u` turns into direction `v`: tan(half the turn), positive when convex. */
const miterSlope = (u, v) => Math.tan(Math.atan2(cross(u, v), u.x * v.x + u.y * v.y) / 2);

/** How far a path runs straight inward from a gate that is at or beyond the tile center. */
const GATE_LEAD = 0.35;

/** Axial coordinates (fractional) of a point in hex-pixel space. */
const toAxial = ({ x, y }) => ({ q: (2 / 3) * x, r: -x / 3 + (Math.sqrt(3) / 3) * y });

/**
 * Where the way of the spawnpoint begins once a gate stands: in the doorway, then straight in (through the tile center
 * when that lies behind the gate).
 */
function gateEntry({ c }, door, out) {
  const depth = (door.x - c.x) * out.x + (door.y - c.y) * out.y;
  const lead = depth > 0.1 ? c : { x: door.x - out.x * GATE_LEAD, y: door.y - out.y * GATE_LEAD };
  return [toAxial(door), toAxial(lead)];
}

/**
 * The wall of an outline: one piece per edge, and one gate per run of skipped edges.
 *
 * The models are hex-ring sections whose ends are mitered at 30°: the normal model closes with its neighbors at convex
 * corners only, the `_flip` model is wider on the inside and covers every other joint once its ends are clipped (`clip`)
 * along the miter planes. Edges are walked with the empire on their left, so a left turn is a convex corner.
 *
 * A gate spans the straight line from the corner where the wall stops to the corner where it goes on, whatever corners of
 * the skipped edges these are. The pieces next to it are mitered to that line.
 * @param {{key:string, corner:number}[]} edges  from lib/fog_geometry.js empireOutline
 * @param {{skip?:(edge:object) => boolean, open?:(edge:object) => boolean}} [opts]  skip: these edges
 *   are the opening; open: these edges get no piece, their neighbors keep the joint as if they had one
 * @returns {{
 *   pieces: {key:string, corner:number, x:number, z:number, yaw:number, clip:boolean,
 *     minus:(string|number), plus:(string|number)}[],
 *   gates: {key:string, x:number, z:number, yaw:number, chord:number, miter:number,
 *     entry:{q:number, r:number}[]}[]}}
 *   x/z: center of the owning hex in hex-pixel space, yaw: turns the model's +z (outside) to the edge's outward normal;
 *   minus/plus: joint at the model's -x / +x end: corner type ('convex'|'concave'|'straight') or, next to a gate, the
 *   miter slope. A gate's x/z/yaw place a piece of one hex side so that its wall line lies on the chord; chord: length of
 *   the opening, miter: summed miter slopes of its two ends (a wall line `d` inside is `d·miter` shorter than the chord),
 *   entry: see gateEntry(), in (fractional) axial coordinates.
 */
export function wallLayout(edges, { skip = () => false, open = () => false } = {}) {
  const items = edges.map(outlineEdge);
  const starting = new Map();
  const ending = new Map();
  for (const e of items) {
    starting.set(vertexKey(e.a), e);
    ending.set(vertexKey(e.b), e);
  }

  const gates = [];
  /** Miter slope of the joint between a standing edge and the gate, by the vertex they share. */
  const atGate = new Map();
  for (const first of items) {
    const before = ending.get(vertexKey(first.a));
    if (!skip(first) || !before || skip(before)) continue; // not the start of an opening
    let last = first;
    while (skip(starting.get(vertexKey(last.b)))) last = starting.get(vertexKey(last.b));
    const after = starting.get(vertexKey(last.b));
    const along = { x: last.b.x - first.a.x, y: last.b.y - first.a.y };
    const chord = Math.hypot(along.x, along.y);
    const from = miterSlope(dir(before), along);
    const to = miterSlope(along, dir(after));
    atGate.set(vertexKey(first.a), from);
    atGate.set(vertexKey(last.b), to);
    const out = { x: along.y / chord, y: -along.x / chord }; // the empire is on the left
    gates.push({
      key: first.key,
      x: (first.a.x + last.b.x) / 2 - out.x * APOTHEM,
      z: (first.a.y + last.b.y) / 2 - out.y * APOTHEM,
      yaw: Math.atan2(out.x, out.y),
      chord,
      miter: from + to,
      entry: gateEntry(first, { x: (first.a.x + last.b.x) / 2, y: (first.a.y + last.b.y) / 2 }, out),
    });
  }

  const joint = (from, to, at) => {
    if (atGate.has(at)) return atGate.get(at);
    return from && to ? turn(from, to) : 'straight';
  };
  const pieces = items.filter((e) => !skip(e) && !open(e)).map((e) => {
    const before = ending.get(vertexKey(e.a));
    const after = starting.get(vertexKey(e.b));
    const ends = [joint(before, e, vertexKey(e.a)), joint(e, after, vertexKey(e.b))];
    const mx = (e.a.x + e.b.x) / 2 - e.c.x;
    const mz = (e.a.y + e.b.y) / 2 - e.c.y;
    const yaw = Math.atan2(mx, mz);
    // The model's +x axis after the yaw is (cos, -sin); a→b runs along it or against it
    const forward = (e.b.x - e.a.x) * Math.cos(yaw) - (e.b.y - e.a.y) * Math.sin(yaw) > 0;
    const [minus, plus] = forward ? ends : [ends[1], ends[0]];
    return { key: e.key, corner: e.corner, x: e.c.x, z: e.c.y, yaw, clip: ends.some(needsClip), minus, plus };
  });
  return { pieces, gates };
}

/** Whether an outline edge faces a lake: nothing to defend there, no wall. */
export const facesLake = (edge, terrain) => terrain?.get(edge.facing)?.type === 'lake';

/** Terrain a gate should not open onto. */
const IMPASSABLE = new Set(['lake', 'river', 'rock']);

/**
 * The edges of the spawnpoint tile that are the opening. Usually all it has on the outline: the gate cuts the tile off.
 * A tile joined to the empire by a single edge is walled in instead, and only one edge stays open: the one opposite the
 * joined edge, or the nearest to it that does not face impassable terrain.
 * @param {{key:string, corner:number, facing:string}[]} edges  outline edges of the tile
 */
function spawnOpening(edges, terrain) {
  if (edges.length !== 5) return edges;
  const joined = [0, 1, 2, 3, 4, 5].find((corner) => !edges.some((e) => e.corner === corner));
  const candidates = [3, 2, 4, 1, 5].map((step) => edges.find((e) => e.corner === (joined + step) % 6));
  return [candidates.find((e) => !IMPASSABLE.has(terrain?.get(e.facing)?.type)) ?? candidates[0]];
}

/**
 * Wall of an empire: its whole outline except the lake shores and the docks of a harbor, with a gate at the spawnpoint tile
 * (the critters' way in, see spawnOpening()).
 * @param {Map<string, {type:string}>} tiles
 * @param {Map<string, {type:string}>} [terrain]  season terrain by hex key
 * @param {Map<string, {shores:Map<string, object>}>} [harbors]  rules/harbor_rules.js harborsOn
 */
export function wallLayoutFor(tiles, terrain, harbors) {
  const edges = empireOutline(tiles);
  const edgeId = (e) => `${e.key}:${e.corner}`;
  const opening = new Set();
  for (const [key, { type }] of tiles) {
    if (type !== 'spawnpoint') continue;
    for (const e of spawnOpening(edges.filter((edge) => edge.key === key), terrain)) opening.add(edgeId(e));
  }
  return wallLayout(edges, {
    skip: (edge) => opening.has(edgeId(edge)),
    open: (edge) => facesLake(edge, terrain) || !!harbors?.get(edge.key)?.shores.has(edge.facing),
  });
}

/** Tile types without anything on them that could be tapped. */
const BARE_TILE = new Set(['empty', 'void', 'path', 'slope', 'spawnpoint', 'bridge_0', 'bridge_1', 'bridge_2']);
/** Height above the tile surface at which a tap is matched against the structure of a tile. */
export const TAP_LIFT = 0.25;
/** Radius around the tile center (hex radius 1) that belongs to the tile's structure, not to the wall. */
const TAP_CORE = 0.6;

/**
 * Whether a tap belongs to a tile's structure even where a wall is drawn over it.
 * @param {{x:number, z:number}} point  where the tap's ray is TAP_LIFT above the tiles, in hex-pixel space
 * @param {Map<string, {type:string}>} tiles
 */
export function structureClaimsTap({ x, z }, tiles) {
  const { q, r } = pixelToHex(x, z, 1);
  const tile = tiles.get(hexKey(q, r));
  if (!tile || BARE_TILE.has(tile.type)) return false;
  const c = hexToPixel(q, r, 1);
  return Math.hypot(x - c.x, z - c.y) < TAP_CORE;
}
