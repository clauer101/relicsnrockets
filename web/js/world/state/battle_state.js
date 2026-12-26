/**
 * Live battle state for the 3D world (critters, towers by sid, castle
 * life, debuffs, wave info). Fed by the battle controller from WS messages or
 * replay events; read by the critter/shot/HUD layers every frame. Shots are
 * not kept here: each arrives once and the shot layer flies it.
 *
 * Merging and smoothing use the helpers in lib/critter_motion.js.
 */

import { mergeCritter, shotFromUpdate } from '../../lib/critter_motion.js';

export class BattleState {
  constructor() {
    this.reset();
  }

  reset() {
    /** @type {Map<number, object>} cid → merged critter */
    this.critters = new Map();
    /** @type {Map<number, object>} sid → structure from battle_setup/structure_update */
    this.structures = new Map();
    /** @type {Set<number>} tower sids under a ruler aura */
    this.debuffedSids = new Set();
    /** @type {Array<[number, number]>} [sid, cid] of towers and the critter their turret is focused on */
    this.focusTargets = [];
    this.defenderLife = null;
    this.defenderMaxLife = null;
    /** 'waiting' | 'traveling' | 'in_siege' | 'in_battle' | 'finished' */
    this.phase = 'waiting';
    /** {wave_info, receivedAt} for the next-wave countdown (lib/battle_time.js), or null */
    this.waveSnapshot = null;
    /** Server `wave_infos`: all unstarted waves of all armies (ui/wave_timeline.js) */
    this.waveQueue = [];
    /** Playback speed multiplier for critter smoothing (replay; live = 1). */
    this.playbackSpeed = 1;
    /** A paused replay: shots in flight stand still. */
    this.paused = false;
    /** @type {Record<string, object>} shot key → projectile entry (battle_setup.shots) */
    this.shotCatalog = {};
  }

  /** Critters only — keeps towers, phase and life (end of a battle). */
  clearUnits() {
    this.critters.clear();
    this.debuffedSids.clear();
    this.focusTargets = [];
  }

  get active() {
    return this.critters.size > 0;
  }

  /** @param {object[]} structures  battle_setup / structure_update `structures` */
  setStructures(structures) {
    this.structures = new Map(structures.map((s) => [s.sid, s]));
  }

  /** Projectile catalog from battle_setup (config/shots.yaml). */
  setShotCatalog(catalog) {
    this.shotCatalog = catalog || {};
  }

  /**
   * Apply a battle_update message.
   * @returns {{removed:object[], newShots:object[]}} removed critters (for flying
   *   icons) and the shots fired since the last update
   */
  applyUpdate(msg, now = performance.now()) {
    const removed = [];
    if (msg.critters != null || msg.new_critters != null) {
      const active = new Set();
      for (const c of [...(msg.new_critters || []), ...(msg.critters || [])]) {
        this.critters.set(c.cid, mergeCritter(this.critters.get(c.cid), c, now));
        active.add(c.cid);
      }
      for (const cid of [...this.critters.keys()]) if (!active.has(cid)) this.critters.delete(cid);
      if (Array.isArray(msg.removed_critters)) removed.push(...msg.removed_critters);
    }
    const newShots = (msg.shots || []).map((data) => shotFromUpdate(data, this.structures.get(data.source_sid)));
    if (msg.defender_life != null) {
      this.defenderLife = msg.defender_life;
      if (msg.defender_max_life != null) this.defenderMaxLife = msg.defender_max_life;
    }
    if (msg.debuffed_sids != null) this.debuffedSids = new Set(msg.debuffed_sids);
    if (msg.focus_targets != null) this.focusTargets = msg.focus_targets;
    if ('wave_info' in msg) this.setWaveInfo(msg.wave_info, now);
    if (msg.wave_infos != null) this.waveQueue = msg.wave_infos;
    return { removed, newShots };
  }

  setWaveInfo(waveInfo, now = performance.now()) {
    this.waveSnapshot = waveInfo ? { wave_info: waveInfo, receivedAt: now } : null;
  }
}
