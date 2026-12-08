import { hexCorners, hexToPixel, parseKey } from '../../lib/hex.js';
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

/** Integer key: coordinates of the same vertex differ by float noise, and toFixed would print -0.000 apart from 0.000. */
const vertexKey = (p) => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`;
const cross = (u, v) => u.x * v.y - u.y * v.x;
const dir = (e) => ({ x: e.b.x - e.a.x, y: e.b.y - e.a.y });

/** How the outline turns where an edge ends: toward the empire (convex), away from it (concave) or not at all. */
function turn(from, to) {
  const c = cross(dir(from), dir(to));
  return c > EPS ? 'convex' : c < -EPS ? 'concave' : 'straight';
}

/**
 * One wall piece per outline edge. The models are hex-ring sections whose ends are mitered at 30°: the
 * normal model closes with its neighbors at convex corners only, the `_flip` model is wider on the inside
 * and covers every other combination once its ends are clipped (`clip`) along the miter planes.
 * Clipping opens the solid, so a piece with an open end (next to a skipped edge) is never clipped:
 * it keeps the normal model, whose own end closes it.
 * Edges are walked with the empire on their left, so a left turn is a convex corner.
 * @param {{key:string, corner:number}[]} edges  from lib/fog_geometry.js empireOutline
 * @param {{skip?:(key:string) => boolean}} [opts]  skip: no piece for the edges of these tiles; their neighbors get an 'open' end
 * @returns {{key:string, corner:number, x:number, z:number, yaw:number, clip:boolean,
 *   minus:string, plus:string}[]}
 *   x/z: center of the owning hex in hex-pixel space, yaw: turns the model's +z (outside) to the edge's outward normal;
 *   minus/plus: corner type ('convex'|'concave'|'straight'|'open') at the model's -x / +x end
 */
export function wallPieces(edges, { skip = () => false } = {}) {
  const items = edges.map(({ key, corner }) => {
    const { q, r } = parseKey(key);
    const c = hexToPixel(q, r, 1);
    let a = { x: c.x + CORNERS[corner].x, y: c.y + CORNERS[corner].y };
    const n = CORNERS[(corner + 1) % 6];
    let b = { x: c.x + n.x, y: c.y + n.y };
    if (cross({ x: b.x - a.x, y: b.y - a.y }, { x: c.x - a.x, y: c.y - a.y }) < 0) [a, b] = [b, a];
    return { key, corner, c, a, b };
  });
  const starting = new Map();
  const ending = new Map();
  for (const e of items) {
    starting.set(vertexKey(e.a), e);
    ending.set(vertexKey(e.b), e);
  }
  const corner = (from, to) => {
    if (!from || !to) return 'straight';
    return skip(from.key) || skip(to.key) ? 'open' : turn(from, to);
  };
  return items.filter((e) => !skip(e.key)).map((e) => {
    const before = ending.get(vertexKey(e.a));
    const after = starting.get(vertexKey(e.b));
    const ends = [corner(before, e), corner(e, after)];
    const mx = (e.a.x + e.b.x) / 2 - e.c.x;
    const mz = (e.a.y + e.b.y) / 2 - e.c.y;
    const yaw = Math.atan2(mx, mz);
    // The model's +x axis after the yaw is (cos, -sin); a→b runs along it or against it
    const forward = (e.b.x - e.a.x) * Math.cos(yaw) - (e.b.y - e.a.y) * Math.sin(yaw) > 0;
    const [minus, plus] = forward ? ends : [ends[1], ends[0]];
    return { key: e.key, corner: e.corner, x: e.c.x, z: e.c.y, yaw, clip: ends.includes('concave') && !ends.includes('open'), minus, plus };
  });
}

/**
 * Wall pieces of an empire: its whole outline except the edges of the spawnpoint tile (the critters' way in
 * stays open). The pieces next to the opening get an 'open' end.
 * @param {Map<string, {type:string}>} tiles
 */
export function wallPiecesFor(tiles) {
  return wallPieces(empireOutline(tiles), { skip: (key) => tiles.get(key)?.type === 'spawnpoint' });
}
