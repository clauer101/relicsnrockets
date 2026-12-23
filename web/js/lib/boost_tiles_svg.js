/**
 * Mini map of the tiles a building boosts: its own footprint and the boosted tiles
 * around it. The cells are the server's (`footprint`, `boost_cells`, both relative to
 * the building); this only draws them. Colors come from CSS (`.boost-map`).
 */

const SQRT3 = Math.sqrt(3);
const HEX_SCALE = 0.92; // gap between neighboring hexes

/** Hex corners around the center (x, y), flat-top, unit size. */
function corners(x, y) {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i;
    return `${(x + HEX_SCALE * Math.cos(a)).toFixed(2)},${(y + HEX_SCALE * Math.sin(a)).toFixed(2)}`;
  }).join(' ');
}

/**
 * @param {Array<[number, number]>} own      footprint cells of the building
 * @param {Array<[number, number]>} boosted  boosted cells around it
 * @param {'building'|'tower'} kind          what the boost strengthens (picks the color)
 * @returns {string} SVG markup, '' when nothing is boosted
 */
export function boostMapSvg(own, boosted, kind) {
  if (!boosted?.length) return '';
  const cells = [...(own || []).map((c) => [...c, 'own']), ...boosted.map((c) => [...c, 'boost'])];
  const pts = cells.map(([q, r, role]) => ({ x: 1.5 * q, y: SQRT3 * (q / 2 + r), role }));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs) - 1;
  const minY = Math.min(...ys) - SQRT3 / 2;
  const w = Math.max(...xs) + 1 - minX;
  const h = Math.max(...ys) + SQRT3 / 2 - minY;
  const polys = pts.map((p) => `<polygon class="boost-map__hex boost-map__hex--${p.role}" points="${corners(p.x, p.y)}"/>`).join('');
  return `<svg class="boost-map boost-map--${kind}" preserveAspectRatio="xMidYMid meet" viewBox="${minX.toFixed(2)} ${minY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}" role="img" aria-label="Boosted ${kind} tiles">${polys}</svg>`;
}

/** 'tower' or 'building': which of the two boost effects the item has. */
export function boostKind(effects) {
  return effects && 'tower_boost_effect' in effects ? 'tower' : 'building';
}
