/**
 * Tile the player tapped last (an empty tile). A building or tower picked in the
 * Buildings menu goes there: a single-tile item is placed on it right away, a
 * larger footprint starts as a ghost on it for drag and drop. Taken (cleared)
 * by the next placement, and cleared by any other tap.
 */

let hex = null;

export const buildTarget = {
  /** Tapped tile `{q, r}`, or null. */
  get hex() {
    return hex;
  },
  set(value) {
    hex = value;
  },
  /** Read the tile and clear it. */
  take() {
    const value = hex;
    hex = null;
    return value;
  },
};
