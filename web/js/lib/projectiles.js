/**
 * Projectiles of the 3D world, pure logic (no three.js): how a shot's kind
 * flies and how it moves between two battle_updates.
 *
 * The kinds come from the server's config/shots.yaml (battle_setup.shots); a
 * tower names its kind with `shot:` in structures.yaml. The meshes come from
 * assets/3d_high/projectiles/projectiles.glb and are drawn by world/scene/shots.js.
 */

/** Kind used by a tower that names no (or an unknown) shot: the stone. */
export const DEFAULT_SHOT = 'stone';

/**
 * Look of one shot: its catalog entry plus the tower's own tuning.
 * @param {{shot?:string, shot_scale?:number, shot_arc?:number|null, shot_sprite_scale?:number}} shot
 *   shot of the battle state (tower fields merged in by shotFromUpdate)
 * @param {Record<string, object>} catalog  shot key → entry, from battle_setup.shots
 * @returns {{kind:string, spec:object|null, scale:number, arc:number}}  spec null: nothing to draw
 */
export function projectileFor(shot, catalog = {}) {
  const kind = catalog[shot.shot] ? shot.shot : DEFAULT_SHOT;
  const spec = catalog[kind] ?? null;
  if (!spec) return { kind, spec: null, scale: 1, arc: 0 };
  // shot_sprite_scale was tuned for flat sprites: keep it in a range that stays readable in 3D
  const spriteScale = Math.min(1.5, Math.max(0.65, shot.shot_sprite_scale || 1));
  // beams keep their thickness (the sprite scales of the laser and shock tower meant something else)
  // a spray (flame thrower) takes the tower's shot_scale as the width of its cone
  const scale = spec.motion === 'flight' ? spriteScale * (shot.shot_scale ?? 1)
    : spec.motion === 'spray' ? shot.shot_scale ?? 1 : 1;
  return { kind, spec, scale, arc: shot.shot_arc ?? spec.arc ?? 0 };
}

// ── Motion between updates ───────────────────────────────────
// The server reports path_progress every broadcast interval (250 ms); a flight
// estimates the speed from that and moves on every frame.

const INSTANT_MS = 220; // shot fired and resolved between two updates
const MAX_AHEAD_MS = 300; // never run further ahead of the server than this (paused replay, lag)
const FINISH_MS = 300; // a shot the server dropped arrives within this time
export const BEAM_MIN_MS = 180; // beams and waves stay visible at least this long
export const SPRAY_MIN_MS = 500; // a flame burst lasts at least this long

/** Towers whose fire clip swings before it lets go: ms from the start of the clip to the release. */
export const RELEASE_MS = { CATAPULTS: 330 };

/** @param {{path_progress:number, instant?:boolean, iid?:string}} data  shot of the battle state */
export function newFlight(data, now, playbackSpeed = 1) {
  const p = data.instant ? 0 : data.path_progress;
  // first sample: the shot left within the last interval, on average 125 ms ago
  const perMs = Math.min(0.005, Math.max(0.0003 * playbackSpeed, p / 125));
  return {
    instantMs: data.instant ? INSTANT_MS / Math.max(playbackSpeed, 0.1) : 0,
    born: now, last: now, at: now, server: p, shown: p, rate: perMs, ending: false,
    // the fire clip starts with the flight; it always runs in real time, also in a fast replay
    releaseAt: now + (data.instant ? 0 : RELEASE_MS[data.iid] ?? 0), releasedFrom: null,
  };
}

/**
 * Progress (0..1) to draw, or null while the tower still holds the projectile. The server's flight time stays:
 * after the release the projectile covers the whole way in the rest of it, so it arrives as before.
 */
export function releasedProgress(flight, now) {
  // a shot that arrives before the release is shown anyway
  if (now < flight.releaseAt && !flight.ending) return null;
  flight.releasedFrom ??= Math.min(flight.releaseAt > flight.born ? flight.shown : 0, 0.8);
  return Math.max(0, (flight.shown - flight.releasedFrom) / (1 - flight.releasedFrom));
}

/** True when `data` belongs to the same shot as the flight (and not to the next one of this tower/target pair). */
export function sameShot(flight, data) {
  return !flight.instantMs && !data.instant && data.path_progress >= flight.server;
}

export function feedFlight(flight, data, now) {
  const dt = now - flight.at;
  if (dt > 1 && data.path_progress > flight.server) flight.rate = (data.path_progress - flight.server) / dt;
  flight.server = data.path_progress;
  flight.at = now;
}

/** The server no longer lists the shot: it has arrived (or a newer one took its place). */
export function endFlight(flight) {
  if (flight.ending) return;
  flight.ending = true;
  if (!flight.instantMs) flight.rate = Math.max(flight.rate, (1 - flight.shown) / FINISH_MS);
}

/**
 * Move a flight to `now`.
 * @returns {boolean} false once it is over and can be dropped
 */
export function advanceFlight(flight, now, minMs = 0) {
  const step = now - flight.last;
  flight.last = now;
  if (flight.instantMs) {
    flight.shown = Math.min(1, (now - flight.born) / flight.instantMs);
    return flight.shown < 1;
  }
  if (flight.ending) {
    flight.shown = Math.min(1, flight.shown + flight.rate * step);
    return flight.shown < 1 || now - flight.born < minMs;
  }
  const ahead = Math.min(now - flight.at, MAX_AHEAD_MS);
  flight.shown = Math.max(flight.shown, Math.min(1, flight.server + flight.rate * ahead));
  return true;
}

/** Point of a flight at `t` (0..1) with an arc of `height` in the middle, written into `out`. */
export function flightPoint(origin, target, t, height, out) {
  out.x = origin.x + (target.x - origin.x) * t;
  out.y = origin.y + (target.y - origin.y) * t + height * 4 * t * (1 - t);
  out.z = origin.z + (target.z - origin.z) * t;
  return out;
}

/** Flight direction at `t` (derivative of flightPoint), written into `out`. */
export function flightDirection(origin, target, t, height, out) {
  out.x = target.x - origin.x;
  out.y = target.y - origin.y + height * 4 * (1 - 2 * t);
  out.z = target.z - origin.z;
  return out;
}
