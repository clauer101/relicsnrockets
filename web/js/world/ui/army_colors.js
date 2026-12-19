/**
 * Color slot per attacking army of the running battle, shared by the wave
 * timeline and the attack list so both show the same army in the same color.
 * The colors themselves are CSS ([data-army="n"] in world.css).
 */

const SLOTS = 8;
/** attack_id → slot, in order of first appearance */
const slots = new Map();

/** Slot of an army, assigning the next one on first sight. */
export function armyColor(attackId) {
  if (!slots.has(attackId)) slots.set(attackId, slots.size % SLOTS);
  return slots.get(attackId);
}

/** Slot of an army that already has one, else undefined. */
export function peekArmyColor(attackId) {
  return slots.get(attackId);
}

/** No battle running: the next one starts with the first color again. */
export function resetArmyColors() {
  slots.clear();
}
