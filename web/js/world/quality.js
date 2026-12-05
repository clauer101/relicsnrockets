/**
 * Render quality for this device: `lo` on phones/tablets (touch-first or
 * small screens), `hi` on desktop. Overridable for testing with
 * `?quality=hi|lo` (remembered in localStorage).
 *
 * The level picks the model variant (assets/3d_high | assets/3d_low) and the render
 * settings: `lo` turns off shadows (they double the draw calls) and the
 * looping ambient clips (flags, fire — they keep the GPU busy while idle) and
 * caps the pixel ratio.
 */

const STORAGE_KEY = 'world-model-quality';
const MOBILE_MAX_WIDTH = 1100; // same breakpoint as the classic defense view

/** Screen height (drawing-buffer px) at which a copy turns near / falls back to far, see scene/lod.js. */
const LOD = { tower: { near: 110, far: 90 }, critter: { near: 70, far: 55 } };

/** Towers stay far until they are big on screen — every near tower type costs 13-45 draw calls (x2 with shadows), a far one 2. */
const LOD_TOWERS_BIG = { tower: { near: 200, far: 170 }, critter: LOD.critter };

/** @typedef {{level:'hi'|'lo', shadows:boolean, ambient:boolean, maxPixelRatio:number, lod:typeof LOD}} QualityProfile */

/** @type {Record<'hi'|'lo', QualityProfile>} */
export const QUALITY_PROFILES = {
  hi: { level: 'hi', shadows: true, ambient: true, maxPixelRatio: 2, lod: LOD_TOWERS_BIG },
  lo: { level: 'lo', shadows: false, ambient: false, maxPixelRatio: 1.5, lod: LOD_TOWERS_BIG },
};

/**
 * Remember a quality level for the next start (Settings panel; the model
 * variants are chosen at boot, so the caller reloads the page).
 * @param {'hi'|'lo'} level
 */
export function storeQualityLevel(level) {
  try {
    localStorage.setItem(STORAGE_KEY, level);
  } catch {
    /* storage blocked: the level only lasts via ?quality= */
  }
}

/** @returns {QualityProfile} */
export function detectQuality() {
  return QUALITY_PROFILES[detectLevel()];
}

/** @returns {'hi'|'lo'} */
function detectLevel() {
  const param = new URLSearchParams(window.location.search).get('quality');
  try {
    if (param === 'hi' || param === 'lo') localStorage.setItem(STORAGE_KEY, param);
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'hi' || stored === 'lo') return stored;
  } catch {
    if (param === 'hi' || param === 'lo') return param;
  }
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  return coarse || window.innerWidth <= MOBILE_MAX_WIDTH ? 'lo' : 'hi';
}
