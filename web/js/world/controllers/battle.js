/**
 * Live battle (F14–F22): connects the battle WebSocket (lib/battle_ws.js) and turns its messages into battle state,
 * 3D layers, flying icons, the status widget and the summary overlay.
 *
 * Own defense: connects while the summary lists an active incoming attack.
 * Spectating (`#spectate=<uid>`): always connected, editing locked, the map
 * comes from battle_setup.
 * Replay (`#replay=<key>`): never connected; controllers/replay.js feeds the
 * recorded messages into handleMessage() and shows its own panel.
 */

import { rest } from '../../rest.js';
import { state as store } from '../../state.js';
import { hexKey, pathEntry } from '../../lib/hex.js';
import { pickWatchedAttack } from '../../lib/attacks.js';
import { createBattleWs } from '../../lib/battle_ws.js';
import { _ERA_COLORS } from '../../lib/era_data.js';
import { isTowerType } from '../rules/map_rules.js';
import { resetArmyColors } from '../ui/army_colors.js';

const SUMMARY_DELAY_MS = 1500;   // battle units stay visible briefly after the end
const SETUP_CHECK_MS = 1500;     // re-request setup if it produced no path

export class BattleController {
  /**
   * @param {object} d
   * @param {import('../scene/world_scene.js').WorldScene} d.world
   * @param {import('../state/map_state.js').MapState} d.mapState
   * @param {import('../state/battle_state.js').BattleState} d.battle
   * @param {import('../scene/critters.js').CrittersLayer} d.critters
   * @param {import('../scene/shots.js').ShotsLayer} d.shots
   * @param {import('../scene/battle_hud.js').BattleHud} d.hud
   * @param {import('./ruler_cam.js').RulerCamController} d.rulerCam
   * @param {import('../scene/structures.js').StructuresLayer} d.structures
   * @param {import('./editor.js').EditorController} d.editor
   * @param {import('../ui/overlay_manager.js').OverlayManager} d.overlays
   * @param {import('../scene/picking.js').Picker} d.picker
   * @param {import('../ui/flying_icons.js').FlyingIcons} d.flying
   * @param {import('../ui/wave_timeline.js').WaveTimeline} [d.waveTimeline]
   * @param {import('../ui/battle_status.js').BattleStatus} d.status
   * @param {import('../ui/map_banner.js').MapBanner} d.banner
   * @param {(summary:object) => void} d.onHudSummary  HUD refresh
   * @param {number|null} [d.spectateUid]
   * @param {number|null} [d.attackId]
   * @param {boolean} [d.replay]  replay mode: no socket, no status widget, no server calls
   * @param {((msg:object) => void)|null} [d.onBattleMessage]  live spectating: every battle message (feeds the banner)
   */
  constructor(d) {
    Object.assign(this, d);
    this.onBattleMessage = d.onBattleMessage ?? null;
    this.spectateUid = d.spectateUid ?? null;
    this.attackId = d.attackId ?? null;
    this.replay = !!d.replay;
    this.waveTimeline = d.replay ? null : d.waveTimeline ?? null;
    this._summaryTimer = null;
    this.meta = { attackerLabel: '', defenderName: null, defenderUid: null, elapsedMs: 0, elapsedAt: 0, timeSinceStartS: 0 };
    this._stopTicker = null;
    this._setupTimer = null;
    this.ws = createBattleWs(this._wsContext());
    this.editor.onSelect = (hexes, value) => {
      for (const { q, r } of hexes) this.ws.send({ type: 'set_structure_select', hex_q: q, hex_r: r, select: value });
    };
    this._onVisibility = () => {
      if (document.visibilityState === 'hidden') this.ws.disconnect(); // resume() reconnects
    };
    document.addEventListener('visibilitychange', this._onVisibility);
  }

  start() {
    if (this.spectateUid != null) this.editor.locked = true;
    this._connect();
  }

  /** Called with every fresh summary (HUD refresh) — connects when an attack is active. */
  onSummary(summary) {
    if (!this._foreign) this.status.setAttacks(summary.attacks_incoming || [], summary.attacks_outgoing || []);
    this._follow(pickWatchedAttack(summary.attacks_incoming || []));
    this._connect();
  }

  /**
   * The page is visible again (world/resume.js). A battle that ended meanwhile
   * never sent its battle_summary here, so drop it before reconnecting.
   * @param {object|null} summary  fresh summary; null when it could not be loaded
   */
  resume(summary) {
    if (this.replay) return;
    if (!summary) {
      this._connect();
      return;
    }
    const ongoing = this.spectateUid == null
      && (summary.attacks_incoming || []).some((a) => a.attack_id === this.attackId);
    if (!ongoing) this._reset();
    this.onSummary(summary);
  }

  /** Forget the watched battle (a running one comes back with its battle_setup). */
  _reset() {
    clearTimeout(this._summaryTimer);
    clearTimeout(this._setupTimer);
    const playback = this.battle.playbackSpeed;
    this.battle.reset();
    this.battle.playbackSpeed = playback;
    this._clearLayers();
    if (this.spectateUid == null) this.attackId = null;
    this._setPhase('waiting');
    this._stopTickerIfIdle();
    this.status.hide();
  }

  /**
   * Watch another incoming attack. The world stays open for hours (a page that
   * re-picks on every visit would not), so it follows the most urgent attack — e.g.
   * from a traveling attack to one that just entered its siege — and re-registers
   * for its battle_setup. Never switches away from a running battle.
   */
  _follow(attackId) {
    if (this.replay || this.spectateUid != null || this.battle.phase === 'in_battle' || attackId === this.attackId) return;
    this.attackId = attackId;
    if (attackId != null && this.ws.isConnected()) this.ws.requestResetup();
  }

  _connect() {
    if (this.replay) return;
    if (this.spectateUid != null) this.ws.connect();
    else this.ws.connectIfNeeded();
  }

  _wsContext() {
    return {
      rest,
      getSt: () => store,
      getPendingAttackId: () => this.attackId,
      getSpectateUid: () => this.spectateUid,
      getBattleState: () => ({ phase: this.battle.phase }),
      onMessage: (msg) => this._onMessage(msg),
      addDebugLog: (text) => { if (store.summary?.is_dev) console.debug(`[battle] ${text}`); },
      updateBattleStatusVisibility: (visible) => {
        if (!visible && this.battle.phase !== 'finished') this.status.hide();
      },
      updateStatusFromBattleMsg: () => this._renderStatus(),
      setBattlePhase: (phase) => this._setPhase(phase),
      setPendingAttackId: (id) => { this.attackId = id; },
      // A siege starting on the socket beats the 10 s summary refresh ("Fight now" targets it).
      onAttackPhaseChanged: (msg) => {
        if (msg.attack_id != null && (msg.new_phase === 'in_siege' || msg.new_phase === 'in_battle')) this._follow(msg.attack_id);
      },
      setFakeWaveInfo: (waveInfo) => this.battle.setWaveInfo(waveInfo),
    };
  }

  /** One battle message (from the socket, or a recorded replay event). */
  handleMessage(msg) {
    return this._onMessage(msg);
  }

  _onMessage(msg) {
    this.onBattleMessage?.(msg);
    switch (msg.type) {
      case 'battle_setup': return this._onSetup(msg);
      case 'battle_update': return this._onUpdate(msg);
      case 'battle_status': return this._onStatus(msg);
      case 'structure_update': return this._onStructureUpdate(msg);
      case 'battle_summary': return this._onSummaryMsg(msg);
      default: return undefined;
    }
  }

  // ── Message handlers ──────────────────────────────────────

  _onSetup(msg) {
    const playback = this.battle.playbackSpeed;
    this.battle.reset();
    this.battle.playbackSpeed = playback;
    clearTimeout(this._summaryTimer); // a replay restart must not be cleared by the last end
    this._clearLayers();
    const attack = (store.summary?.attacks_incoming || []).find((a) => a.attack_id === this.attackId);
    this.battle.phase = attack?.phase === 'in_battle' || attack?.phase === 'in_siege' ? attack.phase : 'waiting';
    this.meta.elapsedMs = (attack?.battle_elapsed_seconds ?? 0) * 1000;
    this.meta.elapsedAt = performance.now();
    this.meta.defenderUid = msg.defender_uid ?? null;
    this.meta.defenderName = this._foreign ? msg.defender_name || null : null;
    this.meta.attackerLabel = msg.attacker_army_name || msg.attacker_name || '';

    // Keep local edits that are not saved yet.
    if (msg.tiles && !this.editor.busy) this.mapState.setFromServer({ tiles: msg.tiles, path: msg.path });
    else if (msg.path) this.mapState.setPath(msg.path);
    this.battle.setStructures(msg.structures || []);
    this.battle.setShotCatalog(msg.shots);
    if (!this.editor.busy) this._applyStructureSelects(msg.structures || []);
    if (msg.defender_max_life != null) this.battle.defenderMaxLife = msg.defender_max_life;
    this._setPhase(this.battle.phase);

    clearTimeout(this._setupTimer);
    this._setupTimer = setTimeout(() => {
      if (this.mapState.path.length < 2) this.ws.requestResetup();
    }, SETUP_CHECK_MS);
  }

  _onUpdate(msg) {
    clearTimeout(this._setupTimer);
    const { removed, newShots } = this.battle.applyUpdate(msg);
    this._renderWaves();
    if (this.battle.phase !== 'in_battle' && this.battle.critters.size) this._setPhase('in_battle');
    this.shots.add(newShots); // before the critters layer drops the dead: their position is still needed
    for (const shot of newShots) this.structures.fire(this.shots.towerKey(shot));
    const path = this.mapState.path;
    for (const rc of removed) {
      if (rc.reason === 'died') this.flying.coin(this.picker.projectPathProgress(path, rc.path_progress ?? 0, pathEntry(path, this.mapState.gated)), rc.value);
      else if (rc.reason === 'reached') this.flying.heart(this.picker.projectPathProgress(path, 1), rc.damage);
    }
    this._ensureTicker();
  }

  _onStatus(msg) {
    this.meta.attackerLabel = msg.attacker_army_name || msg.attacker_name || this.meta.attackerLabel;
    if (msg.attacker_username) this.meta.attackerLabel += ` (${msg.attacker_username})`;
    if (this._foreign) this.meta.defenderName = msg.defender_name || this.meta.defenderName;
    if (msg.time_since_start_s != null) {
      this.meta.timeSinceStartS = msg.time_since_start_s;
      this.meta.elapsedMs = msg.time_since_start_s * 1000;
      this.meta.elapsedAt = performance.now();
    }
    if ('wave_info' in msg) this.battle.setWaveInfo(msg.wave_info);
    if (this._foreign && msg.defender_era && _ERA_COLORS[msg.defender_era]) {
      this.structures.setEra(msg.defender_era, _ERA_COLORS[msg.defender_era]);
    }
    this._setPhase(msg.phase || 'waiting');
  }

  _onStructureUpdate(msg) {
    if (!Array.isArray(msg.structures)) return;
    const changes = [];
    for (const [key, tile] of this.mapState.tiles) if (isTowerType(tile.type)) changes.push([key, { type: 'empty' }]);
    this.mapState.applyChanges(changes);
    this.battle.setStructures(msg.structures);
    this._applyStructureSelects(msg.structures, true);
  }

  _onSummaryMsg(msg) {
    this._setPhase('finished');
    this._summaryTimer = setTimeout(() => {
      this.battle.clearUnits();
      this._clearLayers();
      if (this.replay) {
        this._stopTickerIfIdle();
        return; // the recorded map stays as it was
      }
      this.mapState.setPath(msg.path);
      if (!msg.path) this.banner.show('⚠️ No path from spawn to castle — please remove obstacles.');
      this._stopTickerIfIdle();
    }, SUMMARY_DELAY_MS);
    this.overlays.open('battle-summary', {
      msg, defenderUid: this.meta.defenderUid, defenderName: msg.defender_name || this.meta.defenderName, observer: this.replay,
    });
    if (!this._foreign) {
      rest.getSummary().then((s) => {
        this.onHudSummary(s);
        this.onSummary(s);
      }).catch(() => {});
    }
  }

  // ── Helpers ───────────────────────────────────────────────

  /** Showing someone else's battle (spectating or a replay): their names and era, no own refresh. */
  get _foreign() {
    return this.replay || this.spectateUid != null;
  }

  /** Towers from setup/structure_update onto the map (with their target mode). */
  _applyStructureSelects(structures, all = false) {
    const changes = structures
      .filter((s) => all || (s.select && s.select !== 'first'))
      .map((s) => [hexKey(s.q, s.r), { type: s.iid, ...(s.select && s.select !== 'first' ? { select: s.select } : {}) }]);
    if (changes.length) this.mapState.applyChanges(changes);
  }

  _setPhase(phase) {
    this.battle.phase = phase;
    this.editor.inBattle = phase === 'in_battle';
    this._renderStatus();
    this._renderWaves();
    if (phase === 'in_battle') this._ensureTicker();
  }

  _renderStatus() {
    if (this.replay) return; // the replay panel shows the state
    const { phase } = this.battle;
    if (phase === 'waiting' && !this.ws.isConnected()) return;
    this.status.show({ phase, foreign: this._foreign });
  }

  /** Upcoming waves, only while the battle runs (none in a replay). */
  _renderWaves() {
    if (this.battle.phase !== 'in_battle') resetArmyColors();
    this.waveTimeline?.update(this.battle.phase === 'in_battle' ? this.battle.waveQueue : []);
  }

  /** "Fight now": end the siege of an army early (own defense only; default: the followed attack). */
  async fightNow(attackId = this.attackId) {
    if (attackId == null) return false;
    let error;
    try {
      const resp = await rest.skipSiege(attackId);
      if (resp?.success !== false) return true;
      error = resp.error;
    } catch (err) {
      error = err.message;
    }
    this.banner.show(`⚠️ ${error || 'Could not start the battle'}`, { level: 'error' });
    return false;
  }

  _ensureTicker() {
    if (this._stopTicker) return;
    this._stopTicker = this.world.addTicker((dt) => this._frame(dt));
  }

  _stopTickerIfIdle() {
    if (this._stopTicker && !this.battle.active && !this.shots.count && this.battle.phase !== 'in_battle') {
      this._stopTicker();
      this._stopTicker = null;
    }
  }

  _frame(dt) {
    this.critters.update(dt);
    // Every focused tower turns its turret at its target, not only while a shot is in flight
    for (const [sid, cid] of this.battle.focusTargets) {
      const struct = this.battle.structures.get(sid);
      const target = this.critters.centerOf(cid);
      if (struct && target) this.structures.aim(hexKey(struct.q, struct.r), target);
    }
    this.shots.update();
    this.hud.update();
    this.rulerCam.update();
    // Every frame: a new battle_setup cancels the pending end of the last battle, which would have stopped it
    this._stopTickerIfIdle();
  }

  _clearLayers() {
    this.critters.clear();
    this.shots.clear();
    this.hud.clear();
    this.rulerCam.update(); // a running ruler mode flies back on its own (its ruler is gone)
  }
}
