/** Shared game-phase state — imported by views without circular dependency. */

/**
 * Epoch ms of a server timestamp. The server sends UTC without a zone suffix
 * ("2026-12-19T14:00:00"), which `new Date()` would read as local time.
 * @param {string|null|undefined} iso
 * @returns {number} 0 for an empty value
 */
export function utcMs(iso) {
  return iso ? new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`).getTime() : 0;
}

let _endRally = null;
let _seasonResetActive = false;

export function setEndRally(rally) {
  _endRally = rally;
}

export function setSeasonResetActive(value) {
  _seasonResetActive = value;
}

export function isSeasonResetActive() {
  return _seasonResetActive;
}

/** True when end-criterion was triggered AND the rally has expired — game is frozen. */
export function isGameFrozen() {
  if (_seasonResetActive) return true;
  if (!_endRally) return false;
  if (!_endRally.activated_at) return false;
  if (_endRally.active) return false;
  return true;
}
