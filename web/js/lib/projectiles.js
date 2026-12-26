/**
 * Projectiles of the 3D world, pure logic (no three.js): how a shot's kind
 * flies and how it moves from its tower to its target.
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

// ── Motion ───────────────────────────────────────────────────
// The server sends a shot once, with the time until it arrives (flight_ms, battle time). From then on the
// flight only depends on the frame clock, so it runs evenly however often or irregularly updates arrive.

const MIN_FLIGHT_MS = 200; // a shot that (nearly) arrived before its update is still seen flying
export const BEAM_MIN_MS = 180; // beams and waves stay visible at least this long
export const SPRAY_MIN_MS = 500; // a flame burst lasts at least this long

/** Towers whose fire clip swings before it lets go: ms from the start of the clip to the release. */
export const RELEASE_MS = { CATAPULTS: 330 };

/**
 * @param {{flight_ms:number, iid?:string}} data  shot of the battle state
 * @param {number} now  performance.now()
 * @param {number} [playbackSpeed]  battle ms per real ms
 */
export function newFlight(data, now, playbackSpeed = 1) {
  const duration = Math.max(MIN_FLIGHT_MS, data.flight_ms || 0);
  // the fire clip always runs in real time, also in a fast replay; the projectile keeps some flight after it
  const release = Math.min((RELEASE_MS[data.iid] ?? 0) * playbackSpeed, duration * 0.8);
  return { born: now, last: now, age: 0, duration, release };
}

/**
 * Move a flight to `now`.
 * @param {number} speed  battle ms per real ms, 0 while paused
 * @param {number} [minMs]  real time the shot stays visible at least
 * @returns {boolean} false once it is over and can be dropped
 */
export function advanceFlight(flight, now, speed = 1, minMs = 0) {
  flight.age += Math.max(0, now - flight.last) * speed;
  flight.last = now;
  return flight.age < flight.duration || now - flight.born < minMs;
}

/**
 * Progress (0..1) to draw, or null while the tower still holds the projectile. After the release it covers
 * the whole way in the rest of the flight time, so it arrives when the server applies the hit.
 */
export function flightProgress(flight) {
  if (flight.age < flight.release) return null;
  return Math.min(1, (flight.age - flight.release) / (flight.duration - flight.release));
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
