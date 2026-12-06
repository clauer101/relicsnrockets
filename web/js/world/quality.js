/**
 * Render settings of the 3D world: shadows, looping ambient clips (flags, fire)
 * and the pixel-ratio cap. There is one profile; the near models always come from
 * assets/3d_high, the flight-level models from assets/3d_far (see scene/lod.js).
 */

/** Screen height (drawing-buffer px) at which a copy turns near / falls back to far, see scene/lod.js. */
const LOD = { tower: { near: 110, far: 90 }, critter: { near: 70, far: 55 } };

/** Towers stay far until they are big on screen — every near tower type costs 13-45 draw calls (x2 with shadows), a far one 2. */
const LOD_TOWERS_BIG = { tower: { near: 200, far: 170 }, critter: LOD.critter };

/** @typedef {{shadows:boolean, ambient:boolean, maxPixelRatio:number, lod:typeof LOD, effects:{on:number, off:number}}} QualityProfile */

/** @type {QualityProfile} */
export const QUALITY = { shadows: true, ambient: true, maxPixelRatio: 2, lod: LOD_TOWERS_BIG, effects: { on: 160, off: 130 } };
