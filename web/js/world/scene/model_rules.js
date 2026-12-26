/**
 * Pure rules for placing delivered GLB models on the hex map.
 *
 * Models are used exactly as delivered (no file pipeline), so every model is
 * normalized at load time from its bounding box. Per-model fine tuning lives in
 * web/assets/3d_meta/models.json (keyed by model path).
 *
 * No three.js import: shared by the 3D world, the model gallery tool and the
 * Node unit tests.
 */

/** Top surface of tiles/hex_tile.glb in world units (tile radius = 1). */
export const TILE_TOP = 0.3;

/** Circumradius of tiles/hex_tile.glb (x extent, flat-top hex). */
export const TILE_RADIUS = 0.987;

/** Circumradius of the flat top of hex_tile.glb; below it the rim slopes out to TILE_RADIUS. */
export const TILE_TOP_RADIUS = 0.925;

/** Building models are built on a hex grid of this radius: one unit of it becomes one tile. */
export const BUILDING_GRID = 1.4;

/** Model height of the underside of a building's base plate: it lies on the tile. */
const PLATE_UNDERSIDE = -0.02;

/** Half the width the portal may take on its tile. */
export const PORTAL_HALF_WIDTH = 0.8;

/** Towers are scaled so their footprint fits inside the hex inner radius. */
export const TOWER_FOOTPRINT = 0.85;

/** Half extents of one hex tile's top face (flat-top: corners on ±x, flat sides at ±z = radius·√3/2). */
export const HEX_HALF_X = TILE_RADIUS;
export const HEX_HALF_Z = (TILE_RADIUS * Math.sqrt(3)) / 2;

/** Infantry-like critters are scaled to this height. */
export const CRITTER_HEIGHT = 0.9;

/** Vehicle-like critters (much longer than tall) are scaled to this length. */
export const VEHICLE_LENGTH = 1.6;

/** A critter counts as a vehicle when its depth exceeds height by this factor. */
const VEHICLE_RATIO = 1.3;

const FIRE_CLIP = /(shoot|throw|recoil|pour|rise|elevate|spin\d*|rack\d*|bolt_fly|string_release|windlass)(\.\d+)?$/;
/** Pose clips for the rig (e.g. the catapult's counterweight hanging): never played, the model stays at rest. */
const REST_CLIP = /_weight_hang$/;
const AIM_CLIP = /_turret_rotate$/;

/**
 * Compute the placement transform for a model.
 *
 * @param {'structure'|'critter'|'base'|'portal'|'building'} kind
 * @param {{min:number[], max:number[]}} box  Model-space bounding box [x, y, z].
 * @param {object} [override]  Entry from models.json.
 * @returns {{scale:number, offset:number[], yaw:number, hover:number}}
 *   `offset` is applied after scaling; `yaw` is in radians.
 */
export function normalizeTransform(kind, box, override = {}) {
  const [minX, minY, minZ] = box.min;
  const [maxX, maxY, maxZ] = box.max;
  const height = Math.max(maxY - minY, 1e-6);
  let scale;
  let cx = 0;
  let cz = 0;

  if (kind === 'portal') {
    // The portal ring is wider than a tile; fit its width inside the hex.
    const s = (PORTAL_HALF_WIDTH / Math.max(Math.abs(minX), Math.abs(maxX), 1e-6)) * (override.scale ?? 1);
    return { scale: s, offset: [0, (override.y_offset ?? 0), 0], yaw: ((override.yaw_offset ?? 0) * Math.PI) / 180, hover: 0 };
  }

  if (kind === 'base') {
    // Castle bases are authored as a large hex (≈3 tile radii); scaled so the
    // footprint fills exactly one tile, y = 0 on the tile surface.
    const s = (TILE_RADIUS / Math.max(Math.abs(minX), Math.abs(maxX), 1e-6)) * (override.scale ?? 1);
    return { scale: s, offset: [0, override.y_offset ?? 0, 0], yaw: ((override.yaw_offset ?? 0) * Math.PI) / 180, hover: 0 };
  }

  if (kind === 'building' && override.fit?.grid) {
    // Tile buildings (rules/placement_rules.js buildingFit): at grid scale, the model origin on the
    // anchor tile. Parts below the plate (foundations of moving pieces) stay in the ground.
    const s = 1 / BUILDING_GRID;
    return {
      scale: s,
      offset: [-override.fit.center.x, -Math.max(minY, PLATE_UNDERSIDE) * s + (override.y_offset ?? 0), -override.fit.center.z],
      yaw: ((override.yaw_offset ?? 0) * Math.PI) / 180,
      hover: 0,
    };
  }

  if (kind === 'building') {
    // Buildings are fitted into the bounding box of their footprint (override.fit, see
    // rules/placement_rules.js buildingFit), centered on it, bottom on the tile surface.
    const fit = override.fit ?? { width: 2 * HEX_HALF_X, depth: 2 * HEX_HALF_Z };
    const s = Math.min(fit.width / Math.max(maxX - minX, 1e-6), fit.depth / Math.max(maxZ - minZ, 1e-6)) * (override.scale ?? 1);
    return {
      scale: s,
      offset: [-((minX + maxX) / 2) * s, -minY * s + (override.y_offset ?? 0), -((minZ + maxZ) / 2) * s],
      yaw: ((override.yaw_offset ?? 0) * Math.PI) / 180,
      hover: 0,
    };
  }

  if (kind === 'structure') {
    // Towers are modeled around their origin; a protruding barrel must not
    // shift the body off the tile center, so the origin stays put.
    const radius = Math.max(Math.abs(minX), Math.abs(maxX), Math.abs(minZ), Math.abs(maxZ), 1e-6);
    scale = TOWER_FOOTPRINT / radius;
  } else {
    // Critters (especially carts) often have an off-center pivot.
    cx = (minX + maxX) / 2;
    cz = (minZ + maxZ) / 2;
    const depth = maxZ - minZ;
    scale = depth > height * VEHICLE_RATIO ? VEHICLE_LENGTH / depth : CRITTER_HEIGHT / height;
  }

  scale *= override.scale ?? 1;
  const hover = override.hover_height ?? 0;
  return {
    scale,
    offset: [-cx * scale, -minY * scale + (override.y_offset ?? 0) + hover, -cz * scale],
    yaw: ((override.yaw_offset ?? 0) * Math.PI) / 180,
    hover,
  };
}

/**
 * Sort a model's animation clips into roles.
 *
 * Towers: `aim` is the turret rotation (driven directly toward the target, not
 * played), `fire` clips play once per shot, `ambient` clips loop.
 * Critters: `walk` loops while moving.
 *
 * @param {'structure'|'critter'} kind
 * @param {string[]} names  Clip names in file order.
 * @param {object} [override]  `clips` entry from models.json.
 * @returns {{walk:string|null, aim:string|null, fire:string[], ambient:string[]}}
 */
export function classifyClips(kind, names, override = {}) {
  if (kind === 'base' || kind === 'portal') return { walk: null, aim: null, fire: [], ambient: override.ambient ?? names };
  if (kind === 'critter') {
    return { walk: override.walk ?? names[0] ?? null, aim: null, fire: [], ambient: [] };
  }
  const aim = override.aim ?? names.find((n) => AIM_CLIP.test(n)) ?? null;
  const fire = override.fire ?? names.filter((n) => n !== aim && FIRE_CLIP.test(n));
  const ambient = override.ambient ?? names.filter((n) => n !== aim && !fire.includes(n) && !REST_CLIP.test(n));
  return { walk: null, aim, fire, ambient };
}

/** Logical model id of the castle base of an era ("stone", "medieval", …). */
export function baseModel(era) {
  return `assets/3d/bases/${era}.glb`;
}

/** Asset root per variant: `hi` -> assets/3d_high; `low` -> assets/3d_low. */
export const MODEL_ROOTS = { hi: 'assets/3d_high', low: 'assets/3d_low' };

/**
 * Relative file path of a model variant. The YAML `model` field is the logical
 * model id ("assets/3d/structures/basic_tower.glb"); the files live in the
 * per-quality roots ("assets/3d_high/towers/basic_tower.glb"). Logical folder
 * `structures` is called `towers` on disk.
 * @param {string} model  logical path from the item catalog
 * @param {'hi'|'low'} quality
 */
export function modelPath(model, quality) {
  const rel = model.replace(/^assets\/3d\//, '').replace(/^structures\//, 'towers/');
  return `${MODEL_ROOTS[quality]}/${rel}`;
}

/**
 * Browsers keep model files for a week without asking again. A model that changes under the same name gets the next
 * number here (by logical id), so that it is loaded anew.
 */
const MODEL_REVISIONS = { 'assets/3d/buildings/harbor.glb': 2 };

/** File URL of a model variant (see modelPath). */
export function modelUrl(model, quality) {
  const rev = MODEL_REVISIONS[model];
  return `/${modelPath(model, quality)}${rev ? `?v=${rev}` : ''}`;
}
