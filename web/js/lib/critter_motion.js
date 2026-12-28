/**
 * Battle state helpers for the 3D world: merging critter/shot updates from `battle_update` and moving
 * critters between them.
 *
 * `battle_update` carries changes only. A critter's position is computed here from the last
 * `path_progress` + `speed` the server sent (valid at that message's `elapsed_ms`) and the battle clock.
 */

const SNAP_TILES = 1;    // further off than this: jump instead of gliding
const CORRECT_MS = 300;  // time constant of gliding onto the computed position

/**
 * Merge a critter entry from battle_update into the previous state.
 * Static fields (iid, max_health, scale, …) are only sent with `new_critters`,
 * all others only when they changed.
 * @param {object|undefined} existing  previous merged entry
 * @param {object} data  critter from `new_critters` or `critters`
 * @param {number} elapsedMs  battle time of the message
 */
export function mergeCritter(existing = {}, data, elapsedMs) {
  const moved = data.path_progress != null;
  return {
    iid:               data.iid         ?? existing.iid,
    max_health:        data.max_health  ?? existing.max_health,
    scale:             data.scale       ?? existing.scale       ?? 1.0,
    sprite_y_offset:   data.sprite_y_offset ?? existing.sprite_y_offset ?? 0,
    sprite_key:        data.sprite_key  ?? existing.sprite_key  ?? '',
    aura_radius:       data.aura_radius ?? existing.aura_radius ?? 0,
    is_ruler:          data.is_ruler    ?? existing.is_ruler    ?? false,
    relic_iid:         data.relic_iid   ?? existing.relic_iid   ?? '',
    owner_uid:         data.owner_uid   ?? existing.owner_uid   ?? 0,
    speed:             data.speed       ?? existing.speed       ?? 0,
    path_length:       data.path_length ?? existing.path_length ?? 1,
    path_progress:     data.path_progress ?? existing.path_progress,
    health:            data.health      ?? existing.health,
    slow_remaining_ms: data.slow_remaining_ms ?? existing.slow_remaining_ms ?? 0,
    burn_remaining_ms: data.burn_remaining_ms ?? existing.burn_remaining_ms ?? 0,
    in_aura:           data.in_aura     ?? existing.in_aura     ?? false,
    _anchorMs:         moved ? elapsedMs : existing._anchorMs,
    _renderProgress:   existing._renderProgress ?? data.path_progress,
  };
}

/**
 * Advance a critter's drawn progress by one frame and write it back. It glides onto
 * the computed position and never moves backwards, except for a jump.
 * @param {object} critter  merged entry (mutated: `_renderProgress`)
 * @param {number} dtMs  frame time in ms, already multiplied by playback speed
 * @param {number} clockMs  battle time of this frame
 * @returns {number} the new render progress (0..1)
 */
export function advanceRenderProgress(critter, dtMs, clockMs) {
  const length = critter.path_length > 0 ? critter.path_length : 1;
  const perMs = Math.max(0, critter.speed) / 1000 / length;
  const since = clockMs - critter._anchorMs || 0; // 0 without a battle clock
  const target = Math.min(1, Math.max(0, critter.path_progress + perMs * since));
  const prev = critter._renderProgress ?? target;
  let progress = target;
  if (Math.abs(target - prev) * length <= SNAP_TILES) {
    const moved = prev + perMs * dtMs;
    progress = Math.min(1, Math.max(prev, moved + (target - moved) * Math.min(1, dtMs / CORRECT_MS)));
  }
  critter._renderProgress = progress;
  return progress;
}

/**
 * Build a shot entry from battle_update (sent once per shot); static visuals come
 * from the tower (battle_setup structure), per-shot fields win for old replays.
 * @param {object} data  `{source_sid, target_cid, flight_ms, …}`
 * @param {object} [struct]  structure from battle_setup with this sid
 */
export function shotFromUpdate(data, struct = {}) {
  return {
    source_sid:          data.source_sid,
    target_cid:          data.target_cid,
    shot_type:           data.shot_type           ?? struct.shot_type           ?? 0,
    shot_sprite:         data.shot_sprite          ?? struct.shot_sprite         ?? null,
    shot_sprite_scale:   data.shot_sprite_scale   ?? struct.shot_sprite_scale   ?? 1.0,
    flight_ms:           data.flight_ms,
    origin_q:            data.origin_q            ?? struct.q                   ?? 0,
    origin_r:            data.origin_r            ?? struct.r                   ?? 0,
    projectile_y_offset: data.projectile_y_offset ?? struct.projectile_y_offset ?? 0.0,
    iid:                 struct.iid, // tower type
    shot:                struct.shot ?? '',  // shot key in shots.yaml (battle_setup.shots)
    shot_scale:          struct.shot_scale ?? 1.0,
    shot_arc:            struct.shot_arc ?? null,
  };
}
