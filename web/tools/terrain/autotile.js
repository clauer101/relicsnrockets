/**
 * Water autotiling: edge states of a hex -> tile model + rotation.
 *
 * Edge i is the side shared with neighbor DIRS[i] (js/lib/hex.js). Rotating a
 * model by k * 60° about +Y moves its edge i to edge i + k. The Blender build
 * (rnr_artwork, scripts/models/terrain) uses the same variant table.
 */

export const LAND = 0;
export const LAKE = 1; // open lake water
export const RIVER = 2; // river channel

const lake = (bits) => [...bits].map(Number);

/** The 14 rotation-distinct lake masks, bit i (string position i) = edge i open. */
const LAKE_MASKS = [
  '000000', '100000', '110000', '101000', '100100', '111000', '110100',
  '110010', '101010', '111100', '111010', '110110', '111110', '111111',
];

/**
 * River and mouth tiles that also open one edge (1) to a harbor on the neighboring hex. Only the game places
 * them (js/world/rules/harbor_rules.js), never the generator.
 */
const HARBOR_MASKS = [
  '200001', '200011', '200101', '200110', '201001', '201010', '201100', '201200',
  '202001', '202010', '210000', '210010', '210020', '210100', '210200', '211000',
  '212000', '212020',
];

/** Canonical edge states (rotation 0) of every water model. */
export const WATER_VARIANTS = {
  ...Object.fromEntries(LAKE_MASKS.map((m) => [`lake_${m}`, lake(m)])),
  river_source: [2, 0, 0, 0, 0, 0],
  river_straight: [2, 0, 0, 2, 0, 0],
  river_bend: [2, 0, 2, 0, 0, 0],
  river_fork: [2, 0, 2, 0, 2, 0],
  mouth_straight: [1, 0, 0, 2, 0, 0],
  mouth_left: [1, 0, 2, 0, 0, 0],
  mouth_right: [1, 0, 0, 0, 2, 0],
  ...Object.fromEntries(HARBOR_MASKS.map((m) => [`river_${m}`, lake(m)])),
};

/** Bridge models: a straight river on edges 0/3 plus a deck spanning these two bank edges. */
export const BRIDGE_DECKS = { bridge_a: [1, 4], bridge_b: [2, 5] };

export function rotateStates(states, k) {
  const out = new Array(6);
  for (let i = 0; i < 6; i++) out[(i + k) % 6] = states[i];
  return out;
}

const LOOKUP = new Map();
for (const [variant, states] of Object.entries(WATER_VARIANTS)) {
  for (let rot = 0; rot < 6; rot++) {
    const key = rotateStates(states, rot).join('');
    if (!LOOKUP.has(key)) LOOKUP.set(key, { variant, rot });
  }
}

/** Model and rotation for the 6 edge states, or null if no model fits. */
export function waterVariant(states) {
  return LOOKUP.get(states.join('')) ?? null;
}

/** Edge states of a placed water or bridge model. */
export function statesOf(variant, rot) {
  const base = BRIDGE_DECKS[variant] ? WATER_VARIANTS.river_straight : WATER_VARIANTS[variant];
  return rotateStates(base, rot);
}

/** The two neighbor directions a bridge deck connects. */
export function deckEdges(variant, rot) {
  return BRIDGE_DECKS[variant].map((e) => (e + rot) % 6);
}
