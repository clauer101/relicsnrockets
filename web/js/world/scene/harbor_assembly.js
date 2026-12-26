/**
 * The modular harbor (rnr_artwork: 1_models/scripts/models/buildings/harbor.py, docs/richtlinien.md §14d).
 *
 * Its GLB holds module roots, put together for the water around the placement (rules/harbor_rules.js):
 *   part_core       platform with the warehouse; its front looks to the water
 *   part_quay_a/_b  on every edge toward land
 *   part_dock_a/_b  on every edge toward water; the jetty reaches into the neighboring tile
 *   part_mole       on a corner between two water edges whose waters are apart
 * The water itself belongs to the terrain tiles. Merged as an era base: one draw for the atlas, one for the flames.
 */

import * as THREE from 'three';
import { MODULE_TILE_R, mergeModules, moduleParts } from './base_assembly.js';
import { harborFront } from '../rules/harbor_rules.js';

export function isHarbor(scene) {
  return !!moduleParts(scene).dock_a;
}

/** Yaw that turns a module's front (+z in glTF) to direction `d` of lib/hex.js. */
const yawOf = (d) => ((d + 1) * Math.PI) / 3;

/** Without water next to it (preview, a harbor from before the rule): docks toward the camera. */
const DEFAULT_OPEN = [false, false, false, false, true, true];

/**
 * @param {THREE.Object3D} scene  the loaded harbor scene, not modified
 * @param {THREE.AnimationClip[]} animations
 * @param {{open:boolean[], moles:number[]}|null} links  harborLinks() of the tile
 * @returns {{object:THREE.Group, clips:THREE.AnimationClip[], draws:number}}  in model space, as assembleBase()
 */
export function assembleHarbor(scene, animations, links) {
  const parts = moduleParts(scene);
  const holder = new THREE.Group();
  const put = (kind, yaw, position = null) => {
    if (!parts[kind]) return;
    const copy = parts[kind].clone(true);
    copy.position.set(0, 0, 0);
    if (position) copy.position.copy(position);
    copy.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    copy.scale.set(1, 1, 1);
    holder.add(copy);
  };
  const { open, moles } = links ?? { open: DEFAULT_OPEN, moles: [] };
  const front = harborFront(open);
  put('core', yawOf(front));
  const count = { dock: 0, quay: 0 };
  for (let i = 0; i < 6; i++) { // from the front around, so that the two kinds alternate
    const d = (front + i) % 6;
    const kind = open[d] ? 'dock' : 'quay';
    put(`${kind}_${count[kind]++ % 2 ? 'b' : 'a'}`, yawOf(d));
  }
  for (const d of moles) {
    const angle = (d * Math.PI) / 3; // corner between the edges d and d + 1
    put('mole', angle + Math.PI / 2, new THREE.Vector3(MODULE_TILE_R * Math.cos(angle), 0, -MODULE_TILE_R * Math.sin(angle)));
  }
  return mergeModules(holder, animations, 'modular_harbor');
}
