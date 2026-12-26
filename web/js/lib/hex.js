/**
 * Hex geometry — axial coordinate system for flat-top hexagons.
 *
 * Mirrors python_server/src/gameserver/models/hex.py
 * Reference: https://www.redblobgames.com/grids/hexagons/
 */

// ── Directions (axial: dq, dr) ──────────────────────────────
export const DIRS = [
  [1, 0], // E
  [1, -1], // NE
  [0, -1], // NW
  [-1, 0], // W
  [-1, 1], // SW
  [0, 1], // SE
];

// ── Core functions ──────────────────────────────────────────

/** Create a hex key string for Maps/Sets. */
export function hexKey(q, r) {
  return `${q},${r}`;
}

/** Parse a hex key back to {q, r}. */
export function parseKey(key) {
  const [q, r] = key.split(',').map(Number);
  return { q, r };
}

/** Hex distance (cube metric). */
export function hexDistance(a, b) {
  const dq = Math.abs(a.q - b.q);
  const dr = Math.abs(a.r - b.r);
  const ds = Math.abs(-a.q - a.r - (-b.q - b.r));
  return Math.max(dq, dr, ds);
}

/** Return 6 neighbor coordinates. */
export function hexNeighbors(q, r) {
  return DIRS.map(([dq, dr]) => ({ q: q + dq, r: r + dr }));
}

/** All hexes within radius (inclusive). */
export function hexDisk(cq, cr, radius) {
  const result = [];
  for (let dq = -radius; dq <= radius; dq++) {
    const rMin = Math.max(-radius, -dq - radius);
    const rMax = Math.min(radius, -dq + radius);
    for (let dr = rMin; dr <= rMax; dr++) {
      result.push({ q: cq + dq, r: cr + dr });
    }
  }
  return result;
}

/** All hexes at exactly radius distance. */
export function hexRing(cq, cr, radius) {
  if (radius <= 0) return [{ q: cq, r: cr }];
  const result = [];
  let q = cq - radius,
    r = cr + radius;
  for (const [dq, dr] of DIRS) {
    for (let i = 0; i < radius; i++) {
      result.push({ q, r });
      q += dq;
      r += dr;
    }
  }
  return result;
}

// ── Pixel conversion (flat-top hexagons) ────────────────────

/**
 * Convert axial (q, r) → pixel (x, y).
 * @param {number} q
 * @param {number} r
 * @param {number} size  Distance from center to corner (outer radius).
 * @returns {{x: number, y: number}}
 */
export function hexToPixel(q, r, size) {
  const x = size * ((3 / 2) * q);
  const y = size * ((Math.sqrt(3) / 2) * q + Math.sqrt(3) * r);
  return { x, y };
}

/**
 * Convert pixel (x, y) → axial (q, r), rounded to nearest hex.
 * @param {number} px
 * @param {number} py
 * @param {number} size
 * @returns {{q: number, r: number}}
 */
export function pixelToHex(px, py, size) {
  const q = ((2 / 3) * px) / size;
  const r = ((-1 / 3) * px + (Math.sqrt(3) / 3) * py) / size;
  return cubeRound(q, r);
}

/**
 * 6 corner points for drawing a flat-top hex.
 * @param {number} cx  Center x
 * @param {number} cy  Center y
 * @param {number} size
 * @returns {Array<{x: number, y: number}>}
 */
export function hexCorners(cx, cy, size) {
  const corners = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i;
    corners.push({
      x: cx + size * Math.cos(angle),
      y: cy + size * Math.sin(angle),
    });
  }
  return corners;
}

// ── Internal ────────────────────────────────────────────────

function cubeRound(fq, fr) {
  const fs = -fq - fr;
  let q = Math.round(fq);
  let r = Math.round(fr);
  let s = Math.round(fs);

  const qd = Math.abs(q - fq);
  const rd = Math.abs(r - fr);
  const sd = Math.abs(s - fs);

  if (qd > rd && qd > sd) q = -r - s;
  else if (rd > sd) r = -q - s;

  return { q, r };
}

// ── Critter position ────────────────────────────────────────

/** Point at share `t` of the length of a polyline of (fractional) axial coordinates. */
function alongPolyline(points, t) {
  const lengths = points.slice(1).map((p, i) => {
    const d = hexToPixel(p.q - points[i].q, p.r - points[i].r, 1);
    return Math.hypot(d.x, d.y);
  });
  let left = Math.max(0, t) * lengths.reduce((sum, l) => sum + l, 0);
  let i = 0;
  while (i < lengths.length - 1 && left > lengths[i]) left -= lengths[i++];
  const f = lengths[i] ? left / lengths[i] : 0;
  return { q: points[i].q + (points[i + 1].q - points[i].q) * f, r: points[i].r + (points[i + 1].r - points[i].r) * f };
}

/** The gate entry of a path, or null. `gated`: spawnpoint key -> {entry} (MapState.gated). */
export function pathEntry(path, gated) {
  if (!path || path.length < 2) return null;
  return gated?.get?.(hexKey(path[0].q, path[0].r))?.entry ?? null;
}

/** The path as it is drawn and walked: with a gate it starts in the doorway instead of the spawnpoint's center. */
export function drawnPath(path, gated) {
  const entry = pathEntry(path, gated);
  return entry ? [...entry, ...path.slice(1)] : path;
}

/** Share of a path segment on each side of a hex center over which a turn is rounded (0.5 = from hex border to hex border). */
const TURN_REACH = 0.5;

/** Point at `u` path segments along the straight lines between the hex centers. */
function linearHexPos(path, u, entry) {
  // A city gate: the first segment leads from the doorway to the second hex, in the same share of the progress
  if (entry && u < 1) return alongPolyline([...entry, path[1]], u);
  const idx = Math.min(Math.floor(u), path.length - 2);
  const frac = u - idx;
  const a = path[idx];
  const b = path[idx + 1];
  return { q: a.q + (b.q - a.q) * frac, r: a.r + (b.r - a.r) * frac };
}

/**
 * Interpolated continuous hex-coordinate of a critter on its path.
 *
 * path_progress is normalized [0.0, 1.0] over the whole path.
 * Returns sub-tile-precise floating-point hex coordinates — the critter
 * is between two hex centers, not snapped to a grid tile.
 *
 * Turns are rounded for display: around each inner hex center the critter follows a quadratic
 * Bezier curve that touches both straight segments. The server keeps to the straight lines.
 *
 * @param {Array<{q:number, r:number}>} path  Ordered tile centers.
 * @param {number} path_progress              Normalized [0, 1].
 * @param {Array<{q:number, r:number}>|null} [entry]  gate entry of the path (pathEntry)
 * @returns {{q: number, r: number}}
 */
export function critterHexPos(path, path_progress, entry = null) {
  if (!path || path.length === 0) return { q: 0, r: 0 };
  if (path.length === 1) return { q: path[0].q, r: path[0].r };
  const last = path.length - 1;
  const u = path_progress * last;
  const turn = Math.round(u);
  if (turn <= 0 || turn >= last || Math.abs(u - turn) >= TURN_REACH) return linearHexPos(path, u, entry);
  const from = linearHexPos(path, turn - TURN_REACH, entry);
  const to = linearHexPos(path, turn + TURN_REACH, entry);
  const t = (u - turn + TURN_REACH) / (2 * TURN_REACH);
  const mix = (axis) => (1 - t) ** 2 * from[axis] + 2 * t * (1 - t) * path[turn][axis] + t ** 2 * to[axis];
  return { q: mix('q'), r: mix('r') };
}
