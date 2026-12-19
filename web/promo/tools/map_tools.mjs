/**
 * Map helpers for promo fixtures (Node, no DOM): tile conversion and the
 * server's spawnpoint → castle BFS.
 */

/** Neighbor order of the server BFS (engine/hex_pathfinding.py HEX_DIRS) — decides ties. */
export const HEX_DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

const key = (q, r) => `${q},${r}`;

/** Fixture tile value: a type string, or the object when it carries more than a type. */
export function hexMapToTiles(entries) {
  const tiles = {};
  for (const { q, r, type } of entries) {
    tiles[key(q, r)] = typeof type === 'object' && type !== null && Object.keys(type).length === 1 ? type.type : type;
  }
  return tiles;
}

/** Kind of a tile as the server's tile_kind(): era bases are the castle. */
export function tileKind(value) {
  if (value == null) return '';
  const t = typeof value === 'string' ? { type: value } : value;
  if (t.type === 'building' && String(t.iid || '').startsWith('BASE_')) return 'castle';
  return t.type;
}

/**
 * Shortest path spawnpoint → castle through spawnpoint/path/empty/castle tiles.
 * @param {Object<string, string|object>} tiles
 * @returns {number[][]|null}  [[q, r], ...] from the spawnpoint to the castle
 */
export function findPath(tiles) {
  const castles = new Set();
  const spawns = [];
  for (const [k, v] of Object.entries(tiles)) {
    const kind = tileKind(v);
    if (kind === 'castle') castles.add(k);
    else if (kind === 'spawnpoint') spawns.push(k);
  }
  const passable = new Set(['spawnpoint', 'path', 'empty', 'castle']);
  for (const start of spawns) {
    const [sq, sr] = start.split(',').map(Number);
    const queue = [[sq, sr]];
    const parent = new Map([[start, null]]);
    while (queue.length) {
      const [q, r] = queue.shift();
      const k = key(q, r);
      if (castles.has(k)) {
        const out = [];
        for (let c = k; c != null; c = parent.get(c)) out.push(c.split(',').map(Number));
        return out.reverse();
      }
      for (const [dq, dr] of HEX_DIRS) {
        const nk = key(q + dq, r + dr);
        if (parent.has(nk) || !(nk in tiles) || !passable.has(tileKind(tiles[nk]))) continue;
        parent.set(nk, k);
        queue.push([q + dq, r + dr]);
      }
    }
  }
  return null;
}

/** Replace the era base (all BASE_* tiles) with another era's base iid. */
export function withEraBase(tiles, era) {
  const out = {};
  for (const [k, v] of Object.entries(tiles)) {
    out[k] = typeof v === 'object' && v.type === 'building' && String(v.iid).startsWith('BASE_')
      ? { ...v, iid: `BASE_${era.toUpperCase()}` }
      : v;
  }
  return out;
}
