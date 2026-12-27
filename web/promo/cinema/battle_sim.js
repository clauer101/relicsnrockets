/**
 * Choreographed battle: a small deterministic simulation (towers, shots, hits,
 * deaths, castle life) that feeds the game's own battle layers with the same
 * messages the server sends (battle_setup / battle_update). Everything you see
 * is the real renderer — tower aiming and fire clips, projectiles, health
 * bars, coins and hearts — only the fight itself is scripted, so a shot can
 * be planned to the second and the same battle repeats exactly.
 *
 * Like the server it announces a critter once with its speed and a shot once with its flight time; the renderer
 * moves both by the battle clock. Time comes from the shot (tick(dt) every frame), so frames are exact.
 */

const SQRT3 = Math.sqrt(3);

/** Seeded random in [0, 1). */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class BattleSim {
  /**
   * @param {object} app  window.__world
   * @param {object} dir  Director
   * @param {{towers:object, shots:object, critters:object}} data  promo/data/battle_catalog.json
   */
  constructor(app, dir, data) {
    this.app = app;
    this.dir = dir;
    this.data = data;
    this.running = false;
    this.timeScale = 1;
  }

  /** Slow motion (or fast forward): battle time and animations run at `speed` × real time. */
  slow(speed) {
    this.timeScale = speed;
    this.app.battleCtl.battle.playbackSpeed = speed;
  }

  /** cid of the n-th living critter of an iid (null if none); handy for chase cameras. */
  find(iid, n = 0) {
    return this.critters.filter((c) => c.iid === iid && c.health > 0)[n]?.cid ?? null;
  }

  /** Path step (fractional) of a critter, the last known one when it is gone. */
  stepOf(cid) {
    const c = this.critters.find((x) => x.cid === cid);
    if (c) this._steps.set(cid, Math.min(1, c.progress) * this.pathLength);
    return this._steps.get(cid) ?? 0;
  }

  /**
   * Start a battle on the current map.
   * @param {object} o
   * @param {{iid:string, count:number, start?:number, gap?:number, from?:number, healthFactor?:number, ruler?:boolean}[]} o.waves
   *   critter groups: `start` seconds after the battle begins, `gap` seconds between critters
   * @param {number} [o.from=0]  path steps the critters have already walked when they appear (long mazes)
   * @param {number} [o.speedBoost=6]  critter speed multiplier (the game's critters are slow)
   * @param {number} [o.damageBoost=8]  tower damage multiplier (so the fight takes seconds, not minutes)
   * @param {number} [o.healthFactor=1]  critter health multiplier
   * @param {number} [o.life=48]  castle life at the start
   * @param {number} [o.leakDamage=1]  castle damage per critter that arrives
   * @param {number} [o.seed=7]
   * @param {number} [o.warmup=0]  seconds of battle to run before the first frame
   */
  start(o) {
    const { app, dir, data } = this;
    this.o = { speedBoost: 6, damageBoost: 8, healthFactor: 1, life: 48, leakDamage: 1, seed: 7, warmup: 0, from: 0, ...o };
    this.rand = rng(this.o.seed);
    this.pathLength = dir.state.path.length - 1;
    this.life = this.o.life;
    this.t = 0;
    this.nextCid = 5000;
    this.critters = [];
    this._steps = new Map();
    this.shots = [];
    this.pending = this.o.waves.flatMap((w, wi) => Array.from({ length: w.count }, (_, i) => ({
      at: (w.start ?? 0) + i * (w.gap ?? 0.6), iid: w.iid, ruler: !!w.ruler && i === 0, wave: wi, from: w.from ?? this.o.from, healthFactor: w.healthFactor ?? this.o.healthFactor,
    }))).sort((a, b) => a.at - b.at);

    // towers from the map (sid in tile order)
    this.towers = [];
    let sid = 1;
    for (const [k, v] of Object.entries(dir.tiles)) {
      const iid = typeof v === 'string' ? v : v.type;
      const def = data.towers[iid];
      if (!def) continue;
      const [q, r] = k.split(',').map(Number);
      this.towers.push({
        sid: sid++, iid, q, r, def, cooldown: this.rand() * def.reload_time / 1000,
        select: (typeof v === 'object' && v.select) || def.select || 'first', focus: null,
      });
    }
    this.sidMap = new Map(this.towers.map((t) => [t.sid, t]));

    app.battleCtl.handleMessage({
      type: 'battle_setup',
      bid: 1, replay_key: 'promo', defender_uid: 0, attacker_uid: 0, attacker_uids: [0],
      defender_name: 'Promo', defender_max_life: this.o.life, attacker_name: 'Promo', attacker_army_name: 'Promo',
      tiles: dir.tiles,
      structures: this.towers.map(({ sid: s, iid, q, r, def, select }) => ({
        sid: s, iid, q, r, damage: def.damage, range: def.range, select, shot_type: def.shot_type,
        shot_sprite: def.shot_sprite, shot_sprite_scale: def.shot_sprite_scale,
        projectile_y_offset: def.projectile_y_offset, shot: def.shot, shot_scale: def.shot_scale, shot_arc: def.shot_arc,
      })),
      shots: data.shots,
      path: dir.state.path,
    });
    this.running = true;
    app.battleCtl.battle.paused = true; // until the first frame of the shot
    const warm = this.o.warmup;
    for (let i = 0; i < warm * 30; i++) this.step(1 / 30, false);
    this.send(true);
  }

  stop() {
    this.running = false;
    this.app.battleCtl.handleMessage({ type: 'battle_update', removed_critters: this.critters.map((c) => ({ cid: c.cid })), focus_targets: [] });
    this.critters = [];
  }

  /** World distance between two hexes in fields (one field = neighbor distance). */
  fieldDistance(a, b) {
    const dx = 1.5 * (a.q - b.q);
    const dy = SQRT3 * ((a.q - b.q) / 2 + (a.r - b.r));
    return Math.hypot(dx, dy) / SQRT3;
  }

  critterHex(c) {
    const path = this.dir.state.path;
    const f = Math.min(1, Math.max(0, c.progress)) * (path.length - 1);
    const i = Math.min(path.length - 2, Math.floor(f));
    const u = f - i;
    return { q: path[i].q + (path[i + 1].q - path[i].q) * u, r: path[i].r + (path[i + 1].r - path[i].r) * u };
  }

  /** Advance the simulation by dt seconds of battle time. */
  step(dt, emit = true) {
    const { o, data } = this;
    this.t += dt;
    const removed = [];

    while (this.pending.length && this.pending[0].at <= this.t) {
      const p = this.pending.shift();
      const def = data.critters[p.iid] || { health: 20, speed: 1, scale: 1, armour: 0, damage: 1, value: 10 };
      const health = def.health * p.healthFactor;
      this.critters.push({
        cid: this.nextCid++, iid: p.iid, progress: p.from / this.pathLength, health, max: health, speed: def.speed * o.speedBoost,
        scale: def.scale || 1, armour: def.armour || 0, damage: def.damage || 1, value: def.value || 10,
        ruler: p.ruler, fresh: true,
      });
    }
    for (const c of this.critters) c.progress += (c.speed * dt) / this.pathLength;

    // towers
    for (const tw of this.towers) {
      tw.cooldown -= dt;
      const here = { q: tw.q, r: tw.r };
      const inRange = this.critters.filter((c) => c.health > 0 && c.progress < 1 && this.fieldDistance(here, this.critterHex(c)) <= tw.def.range + 0.15);
      let target = null;
      if (inRange.length) {
        if (tw.select === 'last') target = inRange.reduce((a, b) => (b.progress < a.progress ? b : a));
        else if (tw.select === 'random') target = inRange[Math.floor(this.rand() * inRange.length)];
        else target = inRange.reduce((a, b) => (b.progress > a.progress ? b : a));
      }
      tw.focus = target ? target.cid : null;
      if (target && tw.cooldown <= 0) {
        tw.cooldown += tw.def.reload_time / 1000;
        const d = this.fieldDistance(here, this.critterHex(target));
        const flight = Math.max(0.14, d / Math.max(0.5, tw.def.shot_speed));
        this.shots.push({ sid: tw.sid, cid: target.cid, age: 0, flight, fresh: true });
      }
    }

    // shots arrive
    for (const s of this.shots) s.age += dt;
    for (const s of [...this.shots]) {
      if (s.age < s.flight) continue;
      this.shots.splice(this.shots.indexOf(s), 1);
      const target = this.critters.find((c) => c.cid === s.cid);
      if (!target || target.health <= 0) continue;
      const tw = this.sidMap.get(s.sid);
      const dmg = Math.max(1, tw.def.damage * o.damageBoost - target.armour * 0.2);
      const victims = tw.def.splash ? this.critters.filter((c) => this.fieldDistance(this.critterHex(c), this.critterHex(target)) <= tw.def.splash + 0.2) : [target];
      for (const v of victims) v.health -= dmg;
    }

    // deaths and arrivals
    this.critters = this.critters.filter((c) => {
      if (c.health <= 0) {
        removed.push({ cid: c.cid, reason: 'died', value: c.value, path_progress: Math.min(1, c.progress) });
        return false;
      }
      if (c.progress >= 1) {
        this.life = Math.max(0, this.life - c.damage * o.leakDamage);
        removed.push({ cid: c.cid, reason: 'reached', damage: c.damage * o.leakDamage, path_progress: 1 });
        return false;
      }
      return true;
    });
    this.removedNow = removed;
    if (emit) this.send();
  }

  /** One frame of the shot: `dt` seconds. */
  tick(dt) {
    if (!this.running) return;
    this.app.battleCtl.battle.paused = false;
    this.step(Math.min(0.1, dt) * this.timeScale);
  }

  send(first = false) {
    const fresh = [];
    const changed = [];
    for (const c of this.critters) {
      const now = { cid: c.cid, health: c.health, path_progress: Math.min(1, c.progress) };
      if (c.fresh) {
        fresh.push({
          ...now, iid: c.iid, max_health: c.max, scale: c.scale, sprite_y_offset: 0, sprite_key: c.ruler ? 'ruler_promo' : '', aura_radius: 0,
          is_ruler: c.ruler, owner_uid: 0, speed: c.speed, path_length: this.pathLength,
        });
      } else if (c.health !== c.sent) changed.push(now);
      c.fresh = false;
      c.sent = c.health;
    }
    const shots = this.shots.filter((s) => s.fresh).map((s) => {
      s.fresh = false;
      return { source_sid: s.sid, target_cid: s.cid, flight_ms: (s.flight - s.age) * 1000 };
    });
    this.app.battleCtl.handleMessage({
      type: 'battle_update', elapsed_ms: this.t * 1000,
      new_critters: fresh, critters: changed, shots,
      removed_critters: first ? [] : this.removedNow || [],
      defender_life: this.life,
      focus_targets: this.towers.filter((t) => t.focus != null).map((t) => [t.sid, t.focus]),
    });
  }
}
