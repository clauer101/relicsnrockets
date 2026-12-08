/**
 * Whether the empire may be renamed: only after the season wipe, once the next
 * season's lead time has passed. Same rule as the classic settings page.
 *
 * @param {{game_frozen?:boolean, next_season_leadtime?:string}|null} summary
 * @returns {boolean}
 */
export function renameAllowed(summary) {
  if (!summary?.game_frozen) return false;
  const toUtcMs = (s) => (s ? new Date(s.endsWith('Z') || s.includes('+') ? s : s + 'Z').getTime() : 0);
  return Date.now() >= toUtcMs(summary.next_season_leadtime);
}
