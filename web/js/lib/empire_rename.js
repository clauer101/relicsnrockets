import { utcMs } from './game_state.js';

/**
 * Whether the empire may be renamed: only after the season wipe, once the next
 * season's lead time has passed.
 *
 * @param {{game_frozen?:boolean, next_season_leadtime?:string}|null} summary
 * @returns {boolean}
 */
export function renameAllowed(summary) {
  if (!summary?.game_frozen) return false;
  return Date.now() >= utcMs(summary.next_season_leadtime);
}
