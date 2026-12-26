/**
 * Replays recorded before shots carried `flight_ms`: their battle_updates list every shot in flight with its
 * `path_progress`, again in each update. Rewrite them to the current form (each shot once, with its flight
 * time) so the battle layers know only one kind of message.
 */

/**
 * @param {{t:number, type:string, shots?:object[]}[]} events  sorted by t; rewritten in place
 * @returns {object[]} the same events
 */
export function upgradeShotEvents(events) {
  /** @type {Map<string, object>} "sid_cid" → the shot that was in flight in the previous update */
  let open = new Map();
  const found = [];
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event.type !== 'battle_update' || !event.shots?.some((s) => s.path_progress != null)) {
      if (event.type === 'battle_update') open = new Map();
      continue;
    }
    const still = new Map();
    const fired = [];
    for (const { path_progress: p, instant, ...shot } of event.shots) {
      if (instant) {
        fired.push({ ...shot, flight_ms: 0 });
        continue;
      }
      const key = `${shot.source_sid}_${shot.target_cid}`;
      const known = open.get(key);
      if (known && p >= known.lastP) {
        Object.assign(known, { lastP: p, lastT: event.t });
        still.set(key, known);
        continue;
      }
      const entry = { ...shot, flight_ms: 0 };
      // seen only once: it arrived before the next update
      const next = (events[i + 1]?.t ?? event.t) - event.t;
      const track = { entry, p0: p, t0: event.t, lastP: p, lastT: event.t, next };
      still.set(key, track);
      found.push(track);
      fired.push(entry);
    }
    open = still;
    event.shots = fired;
  }
  for (const { entry, p0, t0, lastP, lastT, next } of found) {
    entry.flight_ms = Math.round(lastP > p0 ? ((1 - p0) * (lastT - t0)) / (lastP - p0) : next);
  }
  return events;
}
