/**
 * Attack helpers shared by the classic defense view and the 3D world.
 */

/**
 * The incoming attack the defense view should follow: a running battle first,
 * else the siege that ends soonest, else the nearest traveling attack.
 * @param {object[]} incoming  summary.attacks_incoming
 * @returns {number|null} attack_id
 */
export function pickWatchedAttack(incoming = []) {
  const battle = incoming.find((a) => a.phase === 'in_battle');
  if (battle) return battle.attack_id;
  const sieges = incoming.filter((a) => a.phase === 'in_siege');
  if (sieges.length) {
    return sieges.reduce((a, b) => ((a.siege_time ?? Infinity) <= (b.siege_time ?? Infinity) ? a : b)).attack_id;
  }
  if (incoming.length) {
    return incoming.reduce((a, b) => ((a.eta_seconds ?? Infinity) <= (b.eta_seconds ?? Infinity) ? a : b)).attack_id;
  }
  return null;
}
