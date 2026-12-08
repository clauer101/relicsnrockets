/**
 * Ground cover (Untergrund) of building tiles: the cover field and the tile-top mesh layout.
 * Pure math, no three.js. The GroundCoverLayer builds the meshes from it; the tests check it.
 *
 * Origin: 1_models/scripts/models/ground_covers/preview.py in the artwork repo, where the look was chosen. The same
 * formula is evaluated here in the preview's units (cell circumradius 1.4) so the noise and the falloff keep their
 * look. Rule per point p of a building tile of era E:
 *   d(p)  = distance from p to the nearest hex that is NOT a building tile of E (hex SDF with six edge normals)
 *   cover = smoothstep(0.12 AP, 0.90 AP, d(p) + 0.22 AP * noise(p))   0 = grass, 1 = cover material
 *   band  = 1 - |2 cover - 1|                                          worn-earth zone between grass and cover
 * Result: a lone building gets a patch that runs out towards the rim, neighbours of the same era join their covers,
 * and a tile surrounded by six same-era tiles is covered completely.
 */

const SQRT3 = Math.sqrt(3);

/** Game units: circumradius of one hex cell (hex_tile.glb) and the gap between neighbouring tiles. */
export const TILE_RADIUS = 1.0;
export const TILE_GAP = 0.05;
const RIM = TILE_RADIUS - TILE_GAP / 2;          // circumradius of the tile top
const APOTHEM = RIM * Math.cos(Math.PI / 6);      // apothem of the tile top
/** Preview units per game unit (preview.py cell radius 1.4); the noise frequencies are defined in preview units. */
const PREVIEW_SCALE = 1.4;

/**
 * Cover texture per era (web/assets/ground, exported by export_textures.py in the artwork repo).
 * `repeat` = world units (game) covered by one texture repeat.
 */
export const COVER_TEXTURES = {
  stone: { url: '/assets/ground/stone.jpg', repeat: 1.6 / PREVIEW_SCALE },
  neolithic: { url: '/assets/ground/neolithic.jpg', repeat: 1.2 / PREVIEW_SCALE },
  bronze: { url: '/assets/ground/bronze.jpg', repeat: 1.2 / PREVIEW_SCALE },
  iron: { url: '/assets/ground/iron.jpg', repeat: 1.2 / PREVIEW_SCALE },
  medieval: { url: '/assets/ground/medieval.jpg', repeat: 1.2 / PREVIEW_SCALE },
};

/** Outward edge normals of the flat-top hex (edge midpoints at 30, 90, ... degrees). */
const EDGE_NORMALS = [30, 90, 150, 210, 270, 330].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return [Math.cos(a), Math.sin(a)];
});

/** Centre of cell (q, r) in game units: same as hexToPixel(q, r, 1) (flat-top, pixel y = world z). */
export function hexCentre(q, r) {
  return { x: 1.5 * q, y: (SQRT3 / 2) * q + SQRT3 * r };
}

/** Signed distance from (px, py) to the hex region of apothem `ap` centred at (cx, cy). */
function sdHex(px, py, cx, cy, ap) {
  const dx = px - cx;
  const dy = py - cy;
  let m = -Infinity;
  for (const [nx, ny] of EDGE_NORMALS) m = Math.max(m, dx * nx + dy * ny);
  return m - ap;
}

/** Smooth pseudo-noise in about -1..1 (sum of sines, domain warped), in preview units. */
function wob(x, y) {
  const v = 0.5 * Math.sin(2.1 * x + 0.7 * Math.sin(1.3 * y))
    + 0.35 * Math.sin(3.7 * y + 1.1 * Math.cos(2.3 * x))
    + 0.25 * Math.sin(5.9 * (x + y) + 0.4)
    + 0.2 * Math.sin(8.3 * (x - y) + 2.0);
  return v / 1.3;
}

function smoothstep(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Cover at a point of a building tile.
 * @param {number} x  game units (world x)
 * @param {number} y  game units (world z)
 * @param {{x:number, y:number}[]} foreign  centres (game units) of the hexes that are not of the building's era
 * @returns {{cover:number, band:number}} cover 0..1 (grass..material), band 0..1 (worn-earth zone)
 */
export function coverAt(x, y, foreign) {
  const s = PREVIEW_SCALE;
  const px = x * s;
  const py = y * s;
  const ap = APOTHEM * s;
  let d = Infinity;
  for (const f of foreign) d = Math.min(d, sdHex(px, py, f.x * s, f.y * s, ap));
  const cover = smoothstep(0.12 * ap, 0.9 * ap, d + 0.22 * ap * wob(px, py));
  return { cover, band: 1 - Math.abs(2 * cover - 1) };
}

/**
 * Hex disc of the tile top (centre at the origin, corners on the RIM): concentric rings of 6k points, triangulated
 * between neighbouring rings. Counter-clockwise seen from +Y (up).
 * @param {number} rings  rings between the centre and the rim
 * @returns {{positions: Float32Array, indices: Uint32Array}}  positions as (x, z) pairs; indices into them
 */
export function discGeometry(rings = 14) {
  const pts = [[0, 0]];
  const ringIdx = [[0]];
  const ringPar = [[0]];
  for (let k = 1; k <= rings; k++) {
    const f = (k / rings) * RIM;
    const corner = [0, 1, 2, 3, 4, 5].map((i) => [f * Math.cos((Math.PI / 3) * i), f * Math.sin((Math.PI / 3) * i)]);
    const idx = [];
    const par = [];
    for (let j = 0; j < 6 * k; j++) {
      const s = j / k;                           // perimeter position in corner units, 0..6
      const c = Math.floor(s) % 6;
      const t = s - Math.floor(s);
      const a = corner[c];
      const b = corner[(c + 1) % 6];
      pts.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      idx.push(pts.length - 1);
      par.push(s);
    }
    ringIdx.push(idx);
    ringPar.push(par);
  }

  const tris = [];
  const add = (a, b, c) => {
    // keep counter-clockwise seen from +Y: normal_y = (b.z - a.z)(c.x - a.x) - (b.x - a.x)(c.z - a.z) > 0
    const [ax, az] = pts[a];
    const [bx, bz] = pts[b];
    const [cx, cz] = pts[c];
    if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) >= 0) tris.push(a, b, c);
    else tris.push(a, c, b);
  };
  for (let j = 0; j < 6; j++) add(0, ringIdx[1][j], ringIdx[1][(j + 1) % 6]);
  for (let k = 2; k <= rings; k++) {
    const A = ringIdx[k - 1];
    const sA = ringPar[k - 1];
    const B = ringIdx[k];
    const sB = ringPar[k];
    const nA = A.length;
    const nB = B.length;
    let i = 0;
    let j = 0;
    while (i < nA || j < nB) {
      const aNext = i + 1 < nA ? sA[i + 1] : sA[0] + 6;
      const bNext = j + 1 < nB ? sB[j + 1] : sB[0] + 6;
      if (i < nA && (j >= nB || aNext <= bNext)) {
        add(A[i % nA], A[(i + 1) % nA], B[j % nB]);
        i++;
      } else {
        add(A[i % nA], B[(j + 1) % nB], B[j % nB]);
        j++;
      }
    }
  }

  const positions = new Float32Array(pts.length * 2);
  pts.forEach(([x, z], i) => {
    positions[2 * i] = x;
    positions[2 * i + 1] = z;
  });
  return { positions, indices: Uint32Array.from(tris) };
}

/** Area of the tile top (game units²), for the tests. */
export function tileTopArea() {
  return (3 * SQRT3 / 2) * RIM * RIM;
}
