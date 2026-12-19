/**
 * Pure building-placement helpers (no DOM, no three.js).
 *
 * The server decides whether an anchor is valid (GET /api/empire/building/spots);
 * these only index that answer and map it to texts and tile lists.
 */

import { hexKey, hexToPixel } from '../../lib/hex.js';
import { HEX_HALF_X, HEX_HALF_Z } from '../scene/model_rules.js';

const REASON_TEXT = {
  outside_territory: 'Outside your territory',
  occupied: 'Tile occupied',
  battle_path: 'Enemy path – battle active',
  path_blocked: 'Path would be blocked',
  predecessor_required: 'Must be built on its predecessor',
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
  };
}

/**
 * Verdict for an anchor. An anchor the server did not list touches no own tile.
 * @returns {{valid:boolean, reason:string|null}}
 */
export function spotCheck(spots, anchor) {
  const key = hexKey(anchor.q, anchor.r);
  if (spots.valid.has(key)) return { valid: true, reason: null };
  return { valid: false, reason: spots.reasons.get(key) || 'outside_territory' };
}

/** Absolute tiles of a footprint anchored at `anchor`. */
export function footprintCells(anchor, footprint) {
  return footprint.map(({ dq, dr }) => ({ q: anchor.q + dq, r: anchor.r + dr }));
}

/**
 * Box a building model is fitted into: the footprint tile centers plus a margin on every side.
 * @param {{dq:number, dr:number}[]} footprint
 * @returns {{width:number, depth:number}}
 */
export function buildingFit(footprint) {
  const pts = footprint.map(({ dq, dr }) => hexToPixel(dq, dr, 1));
  const span = (key) => Math.max(...pts.map((p) => p[key])) - Math.min(...pts.map((p) => p[key]));
  return { width: span('x') + 2 * HEX_HALF_X, depth: span('y') + 2 * HEX_HALF_Z };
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
