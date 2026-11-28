/**
 * Replay (F25, `#replay=<key>`): downloads a recorded battle and feeds its
 * events — the same messages the live battle socket sends — through the
 * battle controller in replay mode, timed by the shared replay clock.
 *
 * The speed (0.5–4×) also scales the critter interpolation and walk clips
 * (battle.playbackSpeed). Shared with the classic replay view (no duplicate
 * algorithms): lib/replay_clock.js, lib/replay_fetch.js, lib/battle_time.js.
 */

import { ReplayClock } from '../../lib/replay_clock.js';
import { fetchReplay } from '../../lib/replay_fetch.js';

export class ReplayController {
  /**
   * @param {object} d
   * @param {string} d.key  replay key
   * @param {import('./battle.js').BattleController} d.battleCtl  in replay mode
   * @param {import('../ui/replay_panel.js').ReplayPanel} d.panel
   * @param {import('../scene/world_scene.js').WorldScene} d.world
   */
  constructor({ key, battleCtl, panel, world }) {
    this.key = key;
    this.battleCtl = battleCtl;
    this.panel = panel;
    this.world = world;
    this.clock = new ReplayClock();
    this._stopTicker = null;
  }

  async load() {
    let data;
    try {
      data = await fetchReplay(this.key, { onProgress: (received, total) => this.panel.setProgress(received, total) });
    } catch (err) {
      this.panel.setStatus(`Error: ${err.message}`);
      return false;
    } finally {
      this.panel.setProgress(null);
    }
    if (!data?.events?.length) {
      this.panel.setStatus('Replay not found or empty');
      return false;
    }
    this.clock = new ReplayClock(data.events);
    this._dispatch(this.clock.due(performance.now())); // battle_setup: the map appears right away
    this.panel.setTime(0, this.clock.totalMs);
    this.panel.setStatus('Ready — press Play');
    this.panel.setButton('play');
    return true;
  }

  /** Main button: play, pause, or restart after the end. */
  toggle() {
    const now = performance.now();
    if (this.clock.finished) {
      this.clock.rewind();
      this._dispatch(this.clock.due(now));
      this.clock.play(now);
    } else if (this.clock.playing) {
      this.clock.pause(now);
      this._stop();
      this.panel.setButton('play');
      this.panel.setStatus('⏸ Paused');
      return;
    } else {
      this.clock.play(now);
    }
    this.panel.setButton('pause');
    this.panel.setStatus('⚔ Playing…');
    this._stopTicker ??= this.world.addTicker(() => this._tick());
  }

  setSpeed(speed) {
    this.clock.setSpeed(speed, performance.now());
    this.battleCtl.battle.playbackSpeed = speed;
  }

  _tick() {
    const now = performance.now();
    this._dispatch(this.clock.due(now));
    this.panel.setTime(this.clock.elapsed(now), this.clock.totalMs);
    if (this.clock.finished) {
      this.clock.pause(now);
      this._stop();
      this.panel.setButton('restart');
      this.panel.setStatus('✓ Replay complete');
    }
  }

  _dispatch(events) {
    for (const evt of events) {
      this.battleCtl.handleMessage(evt);
      if (evt.type === 'battle_setup' || evt.type === 'battle_status') {
        const army = evt.attacker_army_name || evt.attacker_name;
        this.panel.setNames({
          defender: evt.defender_name,
          attacker: army && evt.attacker_username ? `${army} (${evt.attacker_username})` : army,
        });
      }
      if (evt.type === 'battle_update') this.panel.setWave(evt.wave_info);
    }
  }

  _stop() {
    this._stopTicker?.();
    this._stopTicker = null;
  }
}
