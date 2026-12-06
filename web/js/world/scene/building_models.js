/**
 * GLB models for placed buildings and the placement ghost.
 *
 * A building starts as the procedural placeholder (scene/placeholders.js); when its catalog entry names a
 * model that loads, the model replaces the placeholder parts. A missing or broken file keeps the placeholder.
 */

import { buildingFit, cellsCenter } from '../rules/placement_rules.js';
import { attachBuildingModel } from './placeholders.js';

/**
 * Load the model of a building and show it in `group`.
 * @param {import('./models.js').ModelCache} models
 * @param {THREE.Group} group  building placeholder (origin = anchor tile on the tile surface)
 * @param {string|null|undefined} model  logical model path from the catalog
 * @param {{dq:number, dr:number}[]} footprint
 * @returns {Promise<boolean>} whether the model is now shown
 */
export async function showBuildingModel(models, group, model, footprint) {
  if (!model) return false;
  let entry;
  try {
    entry = await models.get(model, 'building', 1, buildingFit(footprint));
  } catch (err) {
    console.warn(`[buildings] ${model} failed to load, keeping placeholder:`, err.message);
    return false;
  }
  if (group.userData.disposed) return false; // removed while loading
  const { object } = models.instantiate(entry);
  attachBuildingModel(group, object, cellsCenter(footprint.map(({ dq, dr }) => ({ q: dq, r: dr }))));
  return true;
}
