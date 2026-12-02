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

/** @typedef {{level:'hi'|'lo', shadows:boolean, ambient:boolean, maxPixelRatio:number}} QualityProfile */

/** @type {Record<'hi'|'lo', QualityProfile>} */
export const QUALITY_PROFILES = {
  hi: { level: 'hi', shadows: true, ambient: true, maxPixelRatio: 2 },
  lo: { level: 'lo', shadows: false, ambient: false, maxPixelRatio: 1.5 },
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
