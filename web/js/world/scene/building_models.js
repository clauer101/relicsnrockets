/**
 * GLB models for placed buildings and the placement ghost.
 *
 * A building starts as the procedural placeholder (scene/placeholders.js); when its catalog entry names a
 * model that loads, the model replaces the placeholder parts. A missing or broken file keeps the placeholder.
 */

import * as THREE from 'three';
import { buildingFit, cellsCenter } from '../rules/placement_rules.js';
import { attachBuildingModel } from './placeholders.js';
import { assembleBase, gateEdges, isModularBase, MODULE_TILE_R } from './base_assembly.js';
import { assembleHarbor, isHarbor } from './harbor_assembly.js';
import { trimObjectPlates } from './plates.js';

/** Playback speed of the 12 fps flipbook clips (as scene/structures.js). */
const FIRE_TIME_SCALE = 0.5;
const SMOKE_TIME_SCALE = 0.05;

/**
 * Load the model of a building and show it in `group`.
 * @param {import('./models.js').ModelCache} models
 * @param {THREE.Group} group  building placeholder (origin = anchor tile on the tile surface)
 * @param {string|null|undefined} model  logical model path from the catalog
 * @param {{dq:number, dr:number}[]} footprint
 * @param {{anchor?:{q:number, r:number}, path?:{q:number, r:number}[], links?:object[]|null}} [where]  modular era bases: the gate goes on the
 *   edge(s) where the critter path enters the footprint (scene/base_assembly.js). links: water next to a harbor
 *   (rules/harbor_rules.js harborSite), one entry per hex of the footprint
 * @returns {Promise<boolean>} whether the model is now shown; a modular base leaves its mixer in group.userData.mixer
 */
export async function showBuildingModel(models, group, model, footprint, { anchor = null, path = [], links = null } = {}) {
  if (!model) return false;
  let entry;
  try {
    entry = await models.get(model, 'building', 1, buildingFit(footprint));
  } catch (err) {
    console.warn(`[buildings] ${model} failed to load, keeping placeholder:`, err.message);
    return false;
  }
  if (group.userData.disposed) return false; // removed while loading
  if (isModularBase(entry.scene)) {
    const harbor = isHarbor(entry.scene);
    const { object, clips } = harbor
      ? assembleHarbor(entry.scene, entry.animations, footprint, links)
      : assembleBase(entry.scene, entry.animations, footprint, anchor ? gateEdges(footprint, anchor, path) : []);
    if (!harbor) trimObjectPlates(object, footprint); // the jetties of a harbor reach over the edge of the tile
    const holder = new THREE.Group();
    holder.scale.setScalar(1 / MODULE_TILE_R); // modules are built at tower scale, origin = anchor cell centre
    holder.add(object);
    attachBuildingModel(group, holder, { x: 0, z: 0 });
    group.userData.modular = !harbor; // follows the critter path
    if (clips.length) {
      const mixer = new THREE.AnimationMixer(object);
      for (const clip of clips) {
        const action = mixer.clipAction(clip);
        action.setEffectiveTimeScale(/smoke/i.test(clip.name) ? SMOKE_TIME_SCALE : /flicker/.test(clip.name) ? FIRE_TIME_SCALE : 1);
        action.time = Math.random() * clip.duration;
        action.play();
      }
      group.userData.mixer = mixer;
    }
    return true;
  }
  const { object, mixer, actions } = models.instantiate(entry);
  attachBuildingModel(group, object, cellsCenter(footprint.map(({ dq, dr }) => ({ q: dq, r: dr }))));
  if (mixer) {
    // Flipbooks (flames, smoke) of a plain building: play them as the modular bases do.
    for (const [name, action] of Object.entries(actions)) {
      action.setEffectiveTimeScale(/smoke/i.test(name) ? SMOKE_TIME_SCALE : /flicker/.test(name) ? FIRE_TIME_SCALE : 1);
      action.time = Math.random() * action.getClip().duration;
      action.play();
    }
    group.userData.mixer = mixer;
  }
  return true;
}
