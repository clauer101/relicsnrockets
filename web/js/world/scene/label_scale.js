/**
 * Scale of DOM labels pinned to the map (construction bars, castle health):
 * they shrink when zoomed out and grow when zoomed in, like the map under them.
 */

/** Camera distance at which a label has its natural size, and the scale limits around it. */
const REF_DISTANCE = 10;
const MIN_SCALE = 0.4;
const MAX_SCALE = 1.2;

/**
 * Set the `--label-scale` CSS variable the label's inner box scales by.
 * @param {HTMLElement} el
 * @param {import('./world_scene.js').WorldScene} world
 */
export function applyLabelScale(el, { camera, controls }) {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, REF_DISTANCE / camera.position.distanceTo(controls.target)));
  el.style.setProperty('--label-scale', scale.toFixed(2));
}
