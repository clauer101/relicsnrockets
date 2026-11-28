/**
 * Battle clock and next-wave countdown, shared by the classic defense view
 * (views/defense/battle_ui.js) and the 3D world (world/ui/battle_status.js).
 */

/** "mm:ss"; negative values get a leading minus (time until arrival). */
export function formatBattleClock(ms) {
  const totalSec = Math.floor(Math.abs(ms) / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  const sign = ms < 0 ? '-' : '';
  return `${sign}${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/**
 * Next-wave line during siege/battle: server `eta_ms` minus the time since the
 * wave_info arrived, plus the remaining siege time while in siege.
 * @param {string} phase
 * @param {{wave_info:object, receivedAt:number}|null} snapshot
 * @param {number} timeSinceStartS  negative during the siege countdown
 * @param {number} now  performance.now()
 */
export function nextWaveText(phase, snapshot, timeSinceStartS, now) {
  if (!snapshot) return phase === 'in_battle' ? 'All waves done' : '-';
  const { wave_info: wi, receivedAt } = snapshot;
  const siegeRemainingMs = phase === 'in_siege' && timeSinceStartS < 0 ? -timeSinceStartS * 1000 : 0;
  const remainingMs = siegeRemainingMs + (wi.eta_ms ?? 0) - (now - receivedAt);
  const etaSec = Math.ceil(remainingMs / 1000);
  const timeStr = etaSec > 0 ? `${etaSec}s` : 'now';
  return `Next Wave (${wi.wave_index}/${wi.total_waves}): ${wi.critter_count}× ${wi.critter_name}, eta: ${timeStr}`;
}

/**
 * Next-wave line in replays: no countdown (replay speed varies).
 * @param {{wave_index:number, total_waves:number, critter_count:number, critter_name:string}|null} wi
 */
export function replayWaveText(wi) {
  return wi ? `(${wi.wave_index}/${wi.total_waves}) ${wi.critter_count}× ${wi.critter_name}` : 'All waves done';
}
