/**
 * Render settings of the 3D world. There are two profiles, `high` and `low`, the same on every
 * device; the player picks one in the settings, and that choice is kept in this browser.
 *
 * Without a choice the device decides: a phone (coarse pointer and a short screen side below
 * PHONE_SHORT_SIDE) starts on `low`, everything else on `high`. `?quality=high|low` overrides
 * both for testing.
 *
 * Only `high` animates fire, smoke and flags (the low models have no such clips).
 */

/** CSS px: a touch device whose shorter screen side is below this is a phone (tablets start on high). */
export const PHONE_SHORT_SIDE = 768;

/**
 * @typedef {object} QualityProfile
 * @property {boolean} shadows  sun shadow map (a second pass over every shadow caster)
 * @property {boolean} ambient  looping ambient clips (fire, smoke, flags)
 * @property {boolean} antialias  MSAA on the canvas
 * @property {boolean} simpleMaterials  cheaper materials: no normal/AO maps, standard instead of physical
 * @property {'hi'|'low'} models  asset variant of the near models and the terrain tile (assets/3d_high or assets/3d_low)
 * @property {number} maxPixelRatio  cap of the device pixel ratio
 */

/** @type {QualityProfile} */
const HIGH = { shadows: true, ambient: true, antialias: true, simpleMaterials: false, models: 'hi', maxPixelRatio: 2 };

/** @type {QualityProfile} */
const LOW = { shadows: false, ambient: false, antialias: false, simpleMaterials: true, models: 'low', maxPixelRatio: 1.5 };

export const PROFILES = { high: HIGH, low: LOW };

const QUALITY_KEY = 'e3_quality';

/** The device as seen by the profile choice: coarse (touch) pointer and the shorter screen side in CSS px. */
function deviceInfo() {
  if (typeof window === 'undefined') return { coarse: false, shortSide: Infinity };
  const coarse = !!window.matchMedia?.('(pointer: coarse)').matches;
  return { coarse, shortSide: Math.min(window.screen?.width || Infinity, window.screen?.height || Infinity) };
}

/**
 * Name of the profile for this page: `?quality=` wins, then the player's choice, then the device.
 * @param {string} [search]  location.search
 * @param {{coarse:boolean, shortSide:number}} [device]
 * @param {string|null} [stored]  the player's choice; anything but a profile name is ignored
 * @returns {'high'|'low'}
 */
export function qualityName(search = typeof window === 'undefined' ? '' : window.location.search, device = deviceInfo(), stored = storedQuality()) {
  const asked = new URLSearchParams(search).get('quality');
  if (Object.hasOwn(PROFILES, asked)) return asked;
  if (Object.hasOwn(PROFILES, stored)) return stored;
  return device.coarse && device.shortSide < PHONE_SHORT_SIDE ? 'low' : 'high';
}

/** The player's choice, or null (none made, or storage is blocked). */
function storedQuality() {
  try { return globalThis.localStorage?.getItem(QUALITY_KEY) ?? null; } catch { return null; }
}

/**
 * Keep the player's choice. It applies on the next page load: loaded models stay as they are.
 * @param {'high'|'low'} name
 */
export function storeQuality(name) {
  try { globalThis.localStorage?.setItem(QUALITY_KEY, name); } catch { /* storage blocked: the device default stays */ }
}

/** Name of the active profile. */
export const QUALITY_NAME = qualityName();

/** @type {QualityProfile} */
export const QUALITY = PROFILES[QUALITY_NAME];
