/**
 * Projectiles of the 3D world, pure logic (no three.js): which tower shoots
 * what, how each kind flies, and how a shot moves between two battle_updates.
 * The meshes come from assets/3d_high/projectiles/projectiles.glb (built in
 * rnr_artwork, one node per part) and are drawn by world/scene/shots.js.
 */

/**
 * kind → look and motion.
 * parts: GLB node names drawn together; motion: 'flight' (moves origin → target),
 * 'beam' (spans origin → target) or 'wave' (arcs growing from the tower);
 * arc: apex height per world unit of distance; tumble/roll: rad/s;
 * pulse: flicker of the size; grow: size at arrival relative to the start.
 */
export const KINDS = {
  stone:      { parts: ['stone'], motion: 'flight', arc: 0.25, tumble: 9 },
  arrow:      { parts: ['arrow'], motion: 'flight', arc: 0.12 },
  bolt:       { parts: ['bolt'], motion: 'flight', arc: 0.03 },
  cannonball: { parts: ['cannonball'], motion: 'flight', arc: 0.18, tumble: 6 },
  bullet:     { parts: ['bullet'], motion: 'flight', arc: 0 },
  rocket:     { parts: ['rocket', 'rocket_flame'], motion: 'flight', arc: 0.2, roll: 5 },
  tar:        { parts: ['tar'], motion: 'flight', arc: 0.3, tumble: 4 },
  fireball:   { parts: ['fireball', 'fireball_glow'], motion: 'flight', arc: 0.08, roll: 7, pulse: 0.12 },
  iceball:    { parts: ['iceball', 'iceball_glow'], motion: 'flight', arc: 0.05, roll: 5 },
  steam:      { parts: ['steam'], motion: 'flight', arc: 0.05, roll: 2, grow: 2.2 },
  lightning:  { parts: ['lightning'], motion: 'beam' },
  laser:      { parts: ['laser'], motion: 'beam' },
  radiowave:  { parts: ['radiowave'], motion: 'wave' },
};

/** Tower type → kind (`scale` on top of the tower's shot_sprite_scale). */
export const TOWER_PROJECTILES = {
  BASIC_TOWER: { kind: 'stone' },
  SLING_TOWER: { kind: 'stone' },
  DOUBLE_SLING_TOWER: { kind: 'stone' },
  CATAPULTS: { kind: 'stone', scale: 1.7, arc: 0.45 },
  SPIKE_TRAP: { kind: 'arrow', scale: 0.7 },
  ARROW_TOWER: { kind: 'arrow' },
  BALLISTA_TOWER: { kind: 'bolt' },
  ARBELESTE_TOWER: { kind: 'bolt' },
  CROSSBOW_TOWER: { kind: 'bolt' },
  FIRE_TOWER: { kind: 'fireball' },
  BOILING_OIL: { kind: 'fireball' },
  FLAME_THROWER: { kind: 'fireball' },
  NAPALM_THROWER: { kind: 'fireball', scale: 1.3 },
  TAR_TOWER: { kind: 'tar' },
  HEAVY_TOWER: { kind: 'cannonball' },
  CANNON_TOWER: { kind: 'cannonball' },
  BOMBARD_TOWER: { kind: 'cannonball', scale: 1.3, arc: 0.4 },
  RIFLE_TOWER: { kind: 'bullet' },
  GATLING_TOWER: { kind: 'bullet' },
  MG_TOWER: { kind: 'bullet' },
  SNIPER_TOWER: { kind: 'bullet', scale: 1.3 },
  ANTI_AIR_TOWER: { kind: 'bullet', scale: 1.5 },
  COLD_TOWER: { kind: 'iceball' },
  ICE_TOWER: { kind: 'iceball' },
  STEAM_CANNON: { kind: 'steam' },
  SHOCK_TOWER: { kind: 'lightning' },
  PARALYZNG_TOWER: { kind: 'lightning' },
  RADAR_TOWER: { kind: 'radiowave' },
  LASER_TOWER: { kind: 'laser' },
  ROCKET_TOWER: { kind: 'rocket' },
};

/** For towers missing above and old replays: the 2D sprite name says enough. */
const BY_SPRITE = {
  arrow: 'arrow', bolt: 'bolt', fireball: 'fireball', iceball: 'iceball', radio: 'radiowave',
  red_laser: 'laser', rocket: 'rocket', steam: 'steam', tarball: 'tar', shot: 'stone',
};

/**
 * Look of one shot.
 * @param {{iid?:string, shot_sprite?:string, shot_sprite_scale?:number}} shot
 * @returns {{kind:string, scale:number, arc:number}}
 */
export function projectileFor(shot) {
  const tower = TOWER_PROJECTILES[shot.iid];
  const sprite = shot.shot_sprite?.split('/').pop().replace(/\.\w+$/, '');
  const kind = tower?.kind ?? BY_SPRITE[sprite] ?? 'stone';
  const spec = KINDS[kind];
  // shot_sprite_scale was tuned for flat sprites: keep it in a range that stays readable in 3D
  const spriteScale = Math.min(1.5, Math.max(0.65, shot.shot_sprite_scale || 1));
  // beams keep their thickness (the sprite scales of the laser and shock tower meant something else)
  const scale = spec.motion === 'flight' ? spriteScale * (tower?.scale ?? 1) : 1;
  return { kind, scale, arc: tower?.arc ?? spec.arc ?? 0 };
}

// ── Motion between updates ───────────────────────────────────
// The server reports path_progress every broadcast interval (250 ms); a flight
// estimates the speed from that and moves on every frame.

const INSTANT_MS = 220; // shot fired and resolved between two updates
const MAX_AHEAD_MS = 300; // never run further ahead of the server than this (paused replay, lag)
const FINISH_MS = 300; // a shot the server dropped arrives within this time
export const BEAM_MIN_MS = 180; // beams and waves stay visible at least this long

/** @param {{path_progress:number, instant?:boolean}} data  shot of the battle state */
export function newFlight(data, now, playbackSpeed = 1) {
  const p = data.instant ? 0 : data.path_progress;
  // first sample: the shot left within the last interval, on average 125 ms ago
  const perMs = Math.min(0.005, Math.max(0.0003 * playbackSpeed, p / 125));
  return {
    instantMs: data.instant ? INSTANT_MS / Math.max(playbackSpeed, 0.1) : 0,
    born: now, last: now, at: now, server: p, shown: p, rate: perMs, ending: false,
  };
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
