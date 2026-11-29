/**
 * Attack helpers shared by the classic views and the 3D world.
 */

/**
 * The incoming attack to follow: the one that comes next — a running battle,
 * else the siege that is furthest along (least remaining), else the traveling
 * army that is furthest along (smallest ETA). That is the last entry in the
 * display order of sortIncoming().
 * @param {object[]} incoming  summary.attacks_incoming
 * @returns {number|null} attack_id
 */
export function pickWatchedAttack(incoming = []) {
  const active = incoming.filter((a) => a.phase === 'traveling' || a.phase === 'in_siege' || a.phase === 'in_battle');
  return sortIncoming(active).at(-1)?.attack_id ?? null;
}

/**
 * Incoming attacks in display order: traveling (longest ETA first), then siege
 * (longest remaining first), then battle (longest elapsed first).
 * @param {object[]} attacks
 * @returns {object[]} a sorted copy
 */
export function sortIncoming(attacks) {
  const order = { traveling: 0, in_siege: 1, in_battle: 2 };
  return [...attacks].sort((a, b) => {
    const pa = order[a.phase] ?? 3;
    const pb = order[b.phase] ?? 3;
    if (pa !== pb) return pa - pb;
    if (a.phase === 'traveling') return (b.eta_seconds ?? 0) - (a.eta_seconds ?? 0);
    if (a.phase === 'in_siege') return (b.siege_remaining_seconds ?? 0) - (a.siege_remaining_seconds ?? 0);
    if (a.phase === 'in_battle') return (b.battle_elapsed_seconds ?? 0) - (a.battle_elapsed_seconds ?? 0);
    return 0;
  });
}
