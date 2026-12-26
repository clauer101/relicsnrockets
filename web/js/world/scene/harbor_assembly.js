/**
 * The modular harbor (rnr_artwork: 1_models/scripts/models/buildings/harbor.py, docs/richtlinien.md §14d).
 *
 * Its GLB holds module roots, put together for the water around the placement (rules/harbor_rules.js):
 *   part_core       platform with the warehouse; its front looks to the water
 *   part_quay_a/_b  on every edge toward land
 *   part_dock_a/_b  on every edge toward water; the jetty reaches into the neighboring tile
 *   part_mole       on a corner between two water edges whose waters are apart
 *   part_chain      optional: instead of the dock on the front water edge, once per building
 *   part_yard       optional: instead of the core on a hex of a larger harbor without water next to it
 *   part_link       optional: on an edge toward another hex of the harbor, up to that edge; without it a quay is widened
 * The water itself belongs to the terrain tiles. Merged as an era base: one draw for the atlas, one for the flames.
 */

import * as THREE from 'three';
import { MODULE_TILE_R, mergeModules, moduleParts } from './base_assembly.js';
import { harborFront } from '../rules/harbor_rules.js';
import { DIRS, hexToPixel } from '../../lib/hex.js';

export function isHarbor(scene) {
  return !!moduleParts(scene).dock_a;
}

/** Yaw that turns a module's front (+z in glTF) to direction `d` of lib/hex.js. */
const yawOf = (d) => ((d + 1) * Math.PI) / 3;

/** Without water next to it (preview, a harbor from before the rule): docks toward the camera. */
const DEFAULT_OPEN = [false, false, false, false, true, true];
const NONE = [false, false, false, false, false, false];
/** Links of a hex without any water around it: a yard with quays on all sides. */
export const DRY_LINKS = { open: NONE, joint: NONE, moles: [] };

/** How far a quay reaches from the hex center in model space (harbor.py QUAY_AP and the curb behind it). */
const QUAY_REACH = 1.13;
/** Widens a quay up to the shared edge, where it meets the one of the next hex. */
const LINK_SCALE = (MODULE_TILE_R * Math.sqrt(3)) / 2 / QUAY_REACH;

/** Links without water next to the building: docks on the anchor hex only. */
function defaultLinks(footprint) {
  return footprint.map(({ dq, dr }) => ({
    open: dq || dr ? NONE : DEFAULT_OPEN,
    joint: DIRS.map(([q, r]) => footprint.some((o) => o.dq === dq + q && o.dr === dr + r)),
    moles: [],
  }));
}

/**
 * @param {THREE.Object3D} scene  the loaded harbor scene, not modified
 * @param {THREE.AnimationClip[]} animations
 * @param {{dq:number, dr:number}[]} footprint  hexes to build, relative to the anchor
 * @param {import('../rules/harbor_rules.js').HarborLinks[]|null} links  harborSite(), in the order of `footprint`
 * @returns {{object:THREE.Group, clips:THREE.AnimationClip[], draws:number}}  in model space, as assembleBase()
 */
export function assembleHarbor(scene, animations, footprint, links) {
  const parts = moduleParts(scene);
  const holder = new THREE.Group();
  const count = { dock: 0, quay: 0 };
  let chained = !parts.chain;
  (links ?? defaultLinks(footprint)).forEach(({ open, joint, moles }, cell) => {
    const { dq, dr } = footprint[cell];
    const center = hexToPixel(dq, dr, MODULE_TILE_R);
    const put = (kind, yaw, { x = 0, z = 0, scale = 1 } = {}) => {
      if (!parts[kind]) return;
      const copy = parts[kind].clone(true);
      copy.position.set(center.x + x, 0, center.y + z);
      copy.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      copy.scale.set(scale, 1, scale);
      holder.add(copy);
    };
    const front = harborFront(open);
    put(parts.yard && !open.includes(true) ? 'yard' : 'core', yawOf(front));
    for (let i = 0; i < 6; i++) { // from the front around, so that the two kinds alternate
      const d = (front + i) % 6;
      if (joint[d] && parts.link) {
        put('link', yawOf(d));
        continue;
      }
      if (open[d] && !chained) { // the front edge of the first tile at the water
        chained = true;
        put('chain', yawOf(d));
        continue;
      }
      const kind = open[d] ? 'dock' : 'quay';
      put(`${kind}_${count[kind]++ % 2 ? 'b' : 'a'}`, yawOf(d), { scale: joint[d] ? LINK_SCALE : 1 });
    }
    for (const d of moles) {
      const angle = (d * Math.PI) / 3; // corner between the edges d and d + 1
      put('mole', angle + Math.PI / 2, { x: MODULE_TILE_R * Math.cos(angle), z: -MODULE_TILE_R * Math.sin(angle) });
    }
  });
  return mergeModules(holder, animations, 'modular_harbor');
}
