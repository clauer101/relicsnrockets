/**
 * Pure building-placement helpers (no DOM, no three.js).
 *
 * The server decides whether an anchor is valid (GET /api/empire/building/spots);
 * these only index that answer and map it to texts and tile lists.
 */

import { hexDistance, hexKey, hexToPixel, parseKey } from '../../lib/hex.js';

const REASON_TEXT = {
  outside_territory: 'Outside your territory',
  occupied: 'Tile occupied',
  battle_path: 'Enemy path – battle active',
  path_blocked: 'Path would be blocked',
  predecessor_required: 'Must be built on its predecessor',
  water_required: 'Must be next to a lake or river',
  level_ground_required: 'Cannot be built on a slope',
};

/**
 * Reason code → short player-facing text.
 * @param {string} code
 * @param {string[]} [predecessors]  names of the buildings it must be built on
 */
export function reasonText(code, predecessors = []) {
  if (code === 'predecessor_required' && predecessors.length) return `Build on: ${predecessors.join(' or ')}`;
  return REASON_TEXT[code] || 'Cannot build here';
}

/**
 * Index a spots response.
 * @param {{footprint:number[][], current:number[]|null, anchors:number[][], reasons:Object<string,string>}} resp
 */
export function parseSpots(resp) {
  return {
    footprint: (resp.footprint || [[0, 0]]).map(([dq, dr]) => ({ dq, dr })),
    current: resp.current ? { q: resp.current[0], r: resp.current[1] } : null,
    /** Predecessors in the chain (builds_on), and those of them that are built and placed. */
    buildsOn: resp.builds_on || [],
    onTopOf: resp.on_top_of || [],
    valid: new Set((resp.anchors || []).map(([q, r]) => hexKey(q, r))),
    reasons: new Map(Object.entries(resp.reasons || {})),
    /** Valid anchors where another building or tower changes places: anchor → its iid. */
    swaps: new Map(Object.entries(resp.swaps || {})),
    /** Anchors that only need tiles to be bought: anchor → {tiles, tile_cost, item_cost, total_cost}. */
    purchases: new Map(Object.entries(resp.purchases || {})),
  };
}

/**
 * Verdict for an anchor. An anchor the server did not list touches no own tile.
 * `purchase` is set when tiles have to be bought together with the placement.
 * @returns {{valid:boolean, reason:string|null, purchase?:{tiles:number[][], tile_cost:number, item_cost:number, total_cost:number}}}
 */
export function spotCheck(spots, anchor) {
  const key = hexKey(anchor.q, anchor.r);
  if (spots.valid.has(key)) return { valid: true, reason: null };
  const purchase = spots.purchases.get(key);
  if (purchase) return { valid: true, reason: null, purchase };
  return { valid: false, reason: spots.reasons.get(key) || 'outside_territory' };
}

/** Valid anchor (nothing to buy) closest to `hex`, or null if there is none. */
export function nearestValid(spots, hex) {
  let best = null;
  for (const key of spots.valid) {
    const anchor = parseKey(key);
    if (!best || hexDistance(anchor, hex) < hexDistance(best, hex)) best = anchor;
  }
  return best;
}

/** Label of the button that buys the missing tiles and builds. `cost` is the formatted total. */
export function purchaseLabel(purchase, cost) {
  const n = purchase.tiles.length;
  return `Buy ${n > 1 ? `${n} tiles` : 'tile'} & build · 💰 ${cost}`;
}

/** Absolute tiles of a footprint anchored at `anchor`. */
export function footprintCells(anchor, footprint) {
  return footprint.map(({ dq, dr }) => ({ q: anchor.q + dq, r: anchor.r + dr }));
}

/**
 * How a tile building's model is placed: on its grid, with the anchor tile at the
 * model origin. `center` is the footprint center, where the model group stands.
 * @param {{dq:number, dr:number}[]} footprint
 * @returns {{grid:true, footprint:{dq:number, dr:number}[], center:{x:number, z:number}}}
 */
export function buildingFit(footprint) {
  return { grid: true, footprint, center: cellsCenter(footprint.map(({ dq, dr }) => ({ q: dq, r: dr }))) };
}

/** Footprint offset of `hex` relative to `anchor`, or null if the hex is not part of the footprint. */
export function grabOffset(anchor, footprint, hex) {
  const dq = hex.q - anchor.q;
  const dr = hex.r - anchor.r;
  return footprint.some((o) => o.dq === dq && o.dr === dr) ? { dq, dr } : null;
}

/** Anchor that keeps the grabbed footprint tile under the pointer hex. */
export function anchorFromGrab(hex, offset) {
  return { q: hex.q - offset.dq, r: hex.r - offset.dr };
}

/** Center of a set of tiles in world (x, z) — the label anchor of a multi-tile building. */
export function cellsCenter(cells) {
  let x = 0;
  let z = 0;
  for (const { q, r } of cells) {
    const p = hexToPixel(q, r, 1);
    x += p.x;
    z += p.y;
  }
  return { x: x / cells.length, z: z / cells.length };
}

/**
 * Placed buildings from the map tiles: iid → anchor and footprint offsets.
 * The footprint comes from the tiles themselves, so no catalog lookup is needed.
 * @param {Map<string, {type:string, iid?:string, anchor?:boolean}>} tiles
 * @returns {Map<string, {anchor:{q:number,r:number}, footprint:{dq:number,dr:number}[]}>}
 */
export function placedBuildings(tiles) {
  const byIid = new Map();
  for (const [key, tile] of tiles) {
    if (tile.type !== 'building' || !tile.iid) continue;
    const [q, r] = key.split(',').map(Number);
    if (!byIid.has(tile.iid)) byIid.set(tile.iid, { anchor: null, cells: [] });
    const entry = byIid.get(tile.iid);
    entry.cells.push({ q, r });
    if (tile.anchor) entry.anchor = { q, r };
  }
  const out = new Map();
  for (const [iid, { anchor, cells }] of byIid) {
    if (!anchor) continue; // damaged data: no anchor, nothing to draw
    out.set(iid, { anchor, footprint: cells.map((c) => ({ dq: c.q - anchor.q, dr: c.r - anchor.r })) });
  }
  return out;
}

/**
 * Every tile some valid anchor would cover: where the building may go.
 * @returns {{q:number,r:number}[]}
 */
export function usableCells(spots) {
  const seen = new Map();
  for (const key of spots.valid) {
    const [q, r] = key.split(',').map(Number);
    for (const cell of footprintCells({ q, r }, spots.footprint)) seen.set(hexKey(cell.q, cell.r), cell);
  }
  return [...seen.values()];
}
