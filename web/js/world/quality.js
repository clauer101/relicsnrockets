/**
 * Render settings of the 3D world: shadows, looping ambient clips (flags, fire), antialiasing,
 * simplified materials and the pixel-ratio cap. There are two profiles: `desktop` and `mobile`
 * (phones: no shadow pass, no MSAA, a lower pixel-ratio cap, cheaper materials). The near models
 * always come from assets/3d_high, the flight-level models from assets/3d_far (see scene/lod.js).
 *
 * The profile follows the device (a phone: coarse pointer and a short screen side below
 * PHONE_SHORT_SIDE); `?quality=mobile|desktop` overrides it for testing.
 */

/** Screen height (drawing-buffer px) at which a copy turns near / falls back to far, see scene/lod.js. */
const LOD = { tower: { near: 110, far: 90 }, critter: { near: 70, far: 55 } };

/** Towers stay far until they are big on screen — every near tower type costs 13-45 draw calls (x2 with shadows), a far one 2. */
const LOD_TOWERS_BIG = { tower: { near: 200, far: 170 }, critter: LOD.critter };

/** CSS px: a touch device whose shorter screen side is below this is a phone (tablets keep the desktop profile). */
export const PHONE_SHORT_SIDE = 768;

/**
 * @typedef {object} QualityProfile
 * @property {boolean} shadows  sun shadow map (a second pass over every shadow caster)
 * @property {boolean} ambient  looping ambient clips (flags, fire)
 * @property {boolean} antialias  MSAA on the canvas
 * @property {boolean} simpleMaterials  cheaper materials: no normal/AO/emissive maps, standard instead of physical
 * @property {number} maxPixelRatio  cap of the device pixel ratio
 * @property {typeof LOD} lod
 * @property {{on:number, off:number}} effects
 */

/** @type {QualityProfile} */
const DESKTOP = {
  shadows: true, ambient: true, antialias: true, simpleMaterials: false, maxPixelRatio: 2, lod: LOD_TOWERS_BIG, effects: { on: 160, off: 130 },
};

/** @type {QualityProfile} */
const MOBILE = { ...DESKTOP, shadows: false, antialias: false, simpleMaterials: true, maxPixelRatio: 1.5 };

export const PROFILES = { desktop: DESKTOP, mobile: MOBILE };

/** The device as seen by the profile choice: coarse (touch) pointer and the shorter screen side in CSS px. */
function deviceInfo() {
  if (typeof window === 'undefined') return { coarse: false, shortSide: Infinity };
  const coarse = !!window.matchMedia?.('(pointer: coarse)').matches;
  return { coarse, shortSide: Math.min(window.screen?.width || Infinity, window.screen?.height || Infinity) };
}

/**
 * Name of the profile for this page: `?quality=` wins, otherwise phones get 'mobile'.
 * @param {string} [search]  location.search
 * @param {{coarse:boolean, shortSide:number}} [device]
 * @returns {'desktop'|'mobile'}
 */
export function qualityName(search = typeof window === 'undefined' ? '' : window.location.search, device = deviceInfo()) {
  const asked = new URLSearchParams(search).get('quality');
  if (Object.hasOwn(PROFILES, asked)) return asked;
  return device.coarse && device.shortSide < PHONE_SHORT_SIDE ? 'mobile' : 'desktop';
}

/** @type {QualityProfile} */
export const QUALITY = PROFILES[qualityName()];
