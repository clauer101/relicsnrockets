/**
 * Battle state helpers shared by the classic hex map (lib/hex_grid.js) and the
 * 3D world: merging critter/shot updates from `battle_update` and smoothing
 * critter movement between server ticks.
 *
 * Smoothing: each critter keeps a `_renderProgress` that advances at the
 * critter's own speed and is clamped to the server's `path_progress`, so the
 * drawn position never runs ahead of the server.
 */

/**
 * Merge a critter entry from battle_update into the previous state.
 * Static fields (iid, max_health, scale, …) are only sent with `new_critters`.
 * @param {object|undefined} existing  previous merged entry
 * @param {object} data  critter from `new_critters` or `critters`
 * @param {number} now  performance.now()
 */
export function mergeCritter(existing = {}, data, now) {
  const isNew = existing._progressTs == null;
  return {
    iid:               data.iid         ?? existing.iid,
    max_health:        data.max_health  ?? existing.max_health,
    scale:             data.scale       ?? existing.scale       ?? 1.0,
    sprite_y_offset:   data.sprite_y_offset ?? existing.sprite_y_offset ?? 0,
    sprite_key:        data.sprite_key  ?? existing.sprite_key  ?? '',
    aura_radius:       data.aura_radius ?? existing.aura_radius ?? 0,
    is_ruler:          data.is_ruler    ?? existing.is_ruler    ?? false,
    owner_uid:         data.owner_uid   ?? existing.owner_uid   ?? 0,
    speed:             data.speed       ?? existing.speed       ?? 0,
    path_length:       data.path_length ?? existing.path_length ?? 1,
    path_progress:     data.path_progress,
    health:            data.health,
    slow_remaining_ms: data.slow_remaining_ms || 0,
    burn_remaining_ms: data.burn_remaining_ms || 0,
    in_aura:           data.in_aura ?? false,
    _renderProgress:   isNew ? data.path_progress : (existing._renderProgress ?? data.path_progress),
    _progressTs:       now,
  };
}

/**
 * Advance a critter's smoothed progress by one frame and write it back.
 * @param {object} critter  merged entry (mutated: `_renderProgress`)
 * @param {number} dtMs  frame time in ms, already multiplied by playback speed
 * @returns {number} the new render progress (0..1)
 */
export function advanceRenderProgress(critter, dtMs) {
  const progressPerMs = critter.speed > 0 && critter.path_length > 0
    ? (critter.speed / 1000) / critter.path_length
    : 0;
  let progress = critter._renderProgress ?? critter.path_progress;
  progress = progressPerMs > 0
    ? Math.min(critter.path_progress, progress + progressPerMs * dtMs)
    : critter.path_progress; // no speed info: snap to the server
  critter._renderProgress = progress;
  return progress;
}

/** Key of a shot in battle state: one shot per tower/target pair. */
export function shotKey(data) {
  return `${data.source_sid}_${data.target_cid}`;
}

/**
 * Build a shot entry from battle_update; static visuals come from the tower
 * (battle_setup structure), per-shot fields win for old replays.
 * @param {object} data  `{source_sid, target_cid, path_progress, …}`
 * @param {object} [struct]  structure from battle_setup with this sid
 * @returns {object|null} null when the shot has arrived (path_progress ≥ 1)
 */
export function shotFromUpdate(data, struct = {}) {
  if (data.path_progress >= 1.0) return null;
  return {
    source_sid:          data.source_sid,
    target_cid:          data.target_cid,
    shot_type:           data.shot_type           ?? struct.shot_type           ?? 0,
    shot_sprite:         data.shot_sprite          ?? struct.shot_sprite         ?? null,
    shot_sprite_scale:   data.shot_sprite_scale   ?? struct.shot_sprite_scale   ?? 1.0,
    path_progress:       data.path_progress,
    origin_q:            data.origin_q            ?? struct.q                   ?? 0,
    origin_r:            data.origin_r            ?? struct.r                   ?? 0,
    projectile_y_offset: data.projectile_y_offset ?? struct.projectile_y_offset ?? 0.0,
    iid:                 struct.iid, // tower type
    shot:                struct.shot ?? '',  // shot key in shots.yaml (battle_setup.shots)
    shot_scale:          struct.shot_scale ?? 1.0,
    shot_arc:            struct.shot_arc ?? null,
    ...(data.instant ? { instant: true } : {}), // fired and arrived between two updates
  };
}
