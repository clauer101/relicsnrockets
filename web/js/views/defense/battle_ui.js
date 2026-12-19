/**
 * Battle UI: message handlers, status panel, summary overlay, flying HUD icons.
 *
 * ctx = {
 *   getGrid()           → HexGrid | null
 *   getContainer()      → HTMLElement
 *   getSt()             → StateStore
 *   getBattleState()    → mutable _battleState object (will be mutated)
 *   setBattleState(obj) → replace _battleState reference
 *   getPendingAttackId() → number | null
 *   getSpectateUid()    → number | null
 *   addDebugLog(msg)
 *   acquireWakeLock()
 *   releaseWakeLock()
 *   showPersistentError(msg)
 *   clearMapError()
 *   setBattleTitle(label)
 *   updateCastleSprite(eraKey)
 *   rest                → rest client
 *   hexKey(q, r)        → string key
 * }
 */

import { buildBattleSummaryHtml } from '../../lib/battle_summary_html.js';
import { escHtml } from '../../lib/html.js';
import { formatBattleClock, nextWaveText } from '../../lib/battle_time.js';

export function createBattleUi(ctx) {
  let _statusLoopId = null;
  // Snapshot of the last wave_info received from the server + the wall-clock time it arrived.
  // Used to compute a smooth client-side countdown independent of broadcast interval.
  let _waveInfoSnapshot = null;   // { wave_info, receivedAt: DOMHighResTimeStamp }
  let _setupValidTimer = null;    // fires if setup produced an incomplete grid


  function spawnFlyingIcon(imgSrc, cx, cy, label, labelColor) {
    const wrap = ctx.getContainer().querySelector('#canvas-wrap');
    if (!wrap) return;
    const div = document.createElement('div');
    div.className = 'fly-wrap';
    div.style.left = cx + 'px';
    div.style.top = cy + 'px';
    const img = document.createElement('img');
    img.src = imgSrc;
    img.className = 'fly-icon';
    div.appendChild(img);
    if (label != null) {
      const span = document.createElement('span');
      span.className = 'fly-label';
      if (labelColor) span.style.color = labelColor;
      span.textContent = typeof label === 'string' && label.startsWith('-') ? label : '+' + label;
      div.appendChild(span);
    }
    wrap.appendChild(div);
    div.addEventListener('animationend', () => div.remove());
  }

  function onBattleStatus(msg) {
    if (!msg) return;
    const bs = ctx.getBattleState();
    if (bs.phase !== (msg.phase || 'waiting')) {
      ctx.addDebugLog(`Phase: ${bs.phase} → ${msg.phase || 'waiting'}`);
    }
    bs.phase = msg.phase || 'waiting';
    bs.defender_uid = msg.defender_uid;
    bs.defender_name = msg.defender_name || 'Unknown';
    bs.attacker_uid = msg.attacker_uid;
    bs.attacker_name = msg.attacker_name || 'Unknown';
    bs.attacker_army_name = msg.attacker_army_name || '';
    bs.attacker_username = msg.attacker_username || '';
    bs.time_since_start_s = msg.time_since_start_s || 0;
    if (msg.time_since_start_s != null) bs.elapsed_ms = msg.time_since_start_s * 1000;
    if ('wave_info' in msg) {
      bs.wave_info = msg.wave_info;
      _waveInfoSnapshot = msg.wave_info ? { wave_info: msg.wave_info, receivedAt: performance.now() } : null;
    }

    const grid = ctx.getGrid();
    if (msg.phase === 'in_battle' && grid && !grid.battleActive) {
      grid.battleActive = true;
    }

    if (ctx.getSpectateUid() != null && msg.defender_era) {
      ctx.updateCastleSprite(msg.defender_era);
    }

    updateStatusFromBattleMsg();
  }

  function onBattleSetup(msg) {
    console.log('[Battle] Battle setup:', msg);
    ctx.addDebugLog(`🎮 Battle Setup: ${msg.defender_name} vs ${msg.attacker_name}`);
    ctx.acquireWakeLock();

    _waveInfoSnapshot = null;

    // Check if a battle is already in progress from the summary (user opened defense mid-battle)
    const _st = ctx.getSt();
    const _pendingId = ctx.getPendingAttackId();
    const _existingAtk =
      ((_st?.summary?.attacks_incoming || []).find((a) => a.attack_id === _pendingId)) ||
      ((_st?.summary?.attacks_outgoing || []).find((a) => a.attack_id === _pendingId));
    const _resumePhase = _existingAtk?.phase === 'in_battle' ? 'in_battle'
      : _existingAtk?.phase === 'in_siege' ? 'in_siege'
      : 'waiting';
    const _resumeElapsed = _existingAtk?.battle_elapsed_seconds ?? 0;

    ctx.setBattleState({
      active: true,
      bid: msg.bid || null,
      defender_uid: msg.defender_uid || null,
      defender_name: msg.defender_name || '',
      attacker_uids: msg.attacker_uids || [],
      attacker_name: msg.attacker_name || '',
      attacker_army_name: msg.attacker_army_name || '',
      attacker_username: '',
      elapsed_ms: _resumeElapsed * 1000,
      is_finished: false,
      defender_won: null,
      phase: _resumePhase,
      time_since_start_s: _resumeElapsed,
      wave_info: null,
    });

    const grid = ctx.getGrid();
    grid.clearBattle();

    if (msg.tiles) {
      const isDirty = ctx.getSpectateUid() == null && ctx.placement?.isDirtyPath();
      const hasTimer = ctx.getSpectateUid() == null && ctx.placement?.hasAutoSaveTimer();
      if (!isDirty && !hasTimer) {
        grid.fromJSON({ tiles: msg.tiles });
        grid.addVoidNeighbors();
        const _isSpectating = ctx.getSpectateUid() != null;
        const _spectateUid = ctx.getSpectateUid();
        const refetchNeighbors = () => {
          ctx.rest.getMapNeighbors(grid.getVisibleHexBounds(), _isSpectating, _spectateUid)
            .then(data => {
              if (data?.vision_radius != null) grid.visionRadius = data.vision_radius;
              grid.setNeighborTiles(data?.neighbor_tiles || []);
              grid._enemyPaths.clear();
              for (const [uid, path] of Object.entries(data?.enemy_paths || {}))
                grid.setEnemyPath(Number(uid), path);
            })
            .catch(() => {});
        };
        grid.onViewportChange = refetchNeighbors;
        refetchNeighbors();
      }
    }

    if (msg.path) {
      if (ctx.getBattleState().phase === 'in_battle') {
        grid.setBattlePath(msg.path);
      } else {
        const path = msg.path.map((p) => (Array.isArray(p) ? { q: p[0], r: p[1] } : p));
        grid.setDisplayPath(path);
      }
    }

    if (msg.defender_max_life != null) grid._defenderMaxLife = msg.defender_max_life;

    if (msg.structures) {
      for (const s of msg.structures) {
        const key = ctx.hexKey(s.q, s.r);
        const _meta = s.select && s.select !== 'first' ? { select: s.select } : {};
        grid.setTile(s.q, s.r, s.iid, _meta);
        const tile = grid.tiles.get(key);
        if (tile) {
          tile.sid = s.sid;
          tile.structure_data = s;
        }
        grid._structureBySid.set(s.sid, s);
        if (s.shot_sprite) grid._ensureSpriteLoaded('/' + s.shot_sprite, false);
      }
    }

    if (ctx.getBattleState().phase === 'in_battle') grid.battleActive = true;
    grid._dirty = true;

    if (ctx.getSpectateUid() != null && msg.defender_name) {
      ctx.setBattleTitle(`👁 ${msg.defender_name}`);
    }

    // Validate grid: if no battle path was set the setup message was incomplete
    // (missing tiles/path). Schedule a re-request so the server resends a full setup.
    clearTimeout(_setupValidTimer);
    _setupValidTimer = setTimeout(() => {
      const g = ctx.getGrid();
      if (!g.battlePath || g.battlePath.length < 2) {
        ctx.addDebugLog('⚠ Setup produced empty grid — requesting resync');
        g.battleActive = false; // allow the next setup to initialize fully
        ctx.getWs?.()?.requestResetup();
      }
    }, 1500);

    updateStatusFromBattleMsg();
  }

  function onStructureUpdate(msg) {
    const grid = ctx.getGrid();
    if (!msg || !Array.isArray(msg.structures) || !grid) return;
    ctx.addDebugLog(`🏗 Structure update: ${msg.structures.length} towers`);

    const NON_STRUCTURE = new Set(['path', 'castle', 'spawnpoint', 'empty', 'void', 'blocked', 'building']);

    for (const [key, tile] of grid.tiles) {
      if (!NON_STRUCTURE.has(tile.type)) {
        const [q, r] = key.split(',').map(Number);
        grid.setTile(q, r, 'empty');
      }
    }

    const currentSids = new Set(msg.structures.map((s) => s.sid));
    for (const sid of grid._structureBySid.keys()) {
      if (!currentSids.has(sid)) grid._structureBySid.delete(sid);
    }

    for (const s of msg.structures) {
      const _meta = s.select && s.select !== 'first' ? { select: s.select } : {};
      grid.setTile(s.q, s.r, s.iid, _meta);
      const key = ctx.hexKey(s.q, s.r);
      const tile = grid.tiles.get(key);
      if (tile) {
        tile.sid = s.sid;
        tile.structure_data = s;
      }
      grid._structureBySid.set(s.sid, s);
      if (s.shot_sprite) grid._ensureSpriteLoaded('/' + s.shot_sprite, false);
    }

    grid._invalidateBase();
    grid._dirty = true;
  }

  function onBattleUpdate(msg) {
    if (!msg) return;
    const grid = ctx.getGrid();

    // First valid update confirms the grid is rendering correctly — cancel any pending resync.
    clearTimeout(_setupValidTimer);
    _setupValidTimer = null;

    if (grid && !grid.battleActive) grid.battleActive = true;
    grid.notifyBattleUpdate();

    if (msg.critters != null || msg.new_critters != null) {
      const activeCids = new Set();
      for (const c of (msg.new_critters || [])) {
        grid.updateBattleCritter(c);
        activeCids.add(c.cid);
      }
      for (const c of (msg.critters || [])) {
        grid.updateBattleCritter(c);
        activeCids.add(c.cid);
      }
      for (const cid of grid.battleCritters.keys()) {
        if (!activeCids.has(cid)) grid.removeBattleCritter(cid);
      }

      if (msg.removed_critters && Array.isArray(msg.removed_critters)) {
        for (const rc of msg.removed_critters) {
          if (rc.reason === 'died') {
            const raw = grid._getCritterPixelPos(rc.path_progress, grid.hexSize);
            const cx = raw.x * grid.zoom + grid.offsetX;
            const cy = raw.y * grid.zoom + grid.offsetY;
            spawnFlyingIcon(
              '/assets/sprites/hud/flying_coin.webp',
              cx,
              cy,
              rc.value != null ? Math.round(rc.value) : null
            );
          } else if (rc.reason === 'reached') {
            const raw = grid._getCritterPixelPos(1.0, grid.hexSize);
            const cx = raw.x * grid.zoom + grid.offsetX;
            const cy = raw.y * grid.zoom + grid.offsetY;
            spawnFlyingIcon(
              '/assets/sprites/hud/flying_hearth.webp',
              cx,
              cy,
              rc.damage != null ? `-${Math.round(rc.damage)}` : null,
              '#ef5350'
            );
          }
        }
      }
      grid._dirty = true;
    }

    if (msg.shots && Array.isArray(msg.shots)) {
      const activeShotIds = new Set();
      for (const shot of msg.shots) {
        grid.updateBattleShot(shot);
        activeShotIds.add(`${shot.source_sid}_${shot.target_cid}`);
      }
      for (const shot_id of grid.battleShots.keys()) {
        if (!activeShotIds.has(shot_id)) grid.battleShots.delete(shot_id);
      }
    }

    if (msg.defender_life != null) grid.setDefenderLives(msg.defender_life, msg.defender_max_life);
    if (msg.debuffed_sids != null) grid.setDebuffedSids(msg.debuffed_sids);
    if ('wave_info' in msg) {
      ctx.getBattleState().wave_info = msg.wave_info;
      _waveInfoSnapshot = msg.wave_info ? { wave_info: msg.wave_info, receivedAt: performance.now() } : null;
      _updateNextWaveDisplay();
    }
    grid._dirty = true;
  }

  function onBattleSummary(msg) {
    console.log('[Battle] Battle summary:', msg);
    const result = msg.defender_won ? '🎉 Victory' : '💀 Defeat';
    ctx.addDebugLog(`⚔ Battle Finished: ${result}`);

    const bs = ctx.getBattleState();
    bs.is_finished = true;
    bs.defender_won = msg.defender_won || false;
    bs.active = false;
    ctx.releaseWakeLock();
    bs.phase = 'finished';

    const grid = ctx.getGrid();
    setTimeout(() => {
      grid.clearBattle();
      const path = msg.path ? msg.path.map(([q, r]) => ({ q, r })) : null;
      grid.setDisplayPath(path);
      if (!path)
        ctx.showPersistentError('⚠️ No path from spawn to castle — please remove obstacles.');
      else ctx.clearMapError();
    }, 1500);

    showSummary(msg);
    updateStatus('Battle complete!');
  }

  // ── Status panel ──────────────────────────────────────────

  function startStatusLoop() {
    _statusLoopId = setInterval(() => {
      if (ctx.getBattleState().active) ctx.getBattleState().elapsed_ms += 100;
      updateStatusPanel();
      _updateNextWaveDisplay();
    }, 100);
  }

  function stopStatusLoop() {
    if (_statusLoopId) {
      clearInterval(_statusLoopId);
      _statusLoopId = null;
    }
  }

  function updateStatus(text) {
    const el = ctx.getContainer().querySelector('#battle-status-text');
    if (el) el.textContent = text;
  }

  function updateStatusPanel() {
    const bs = ctx.getBattleState();
    const elapsedEl = ctx.getContainer().querySelector('#battle-elapsed');
    if (elapsedEl) {
      if (bs.phase === 'traveling' && bs.eta_seconds != null) {
        bs.eta_seconds = Math.max(0, bs.eta_seconds - 0.1);
        elapsedEl.textContent = formatBattleClock(-bs.eta_seconds * 1000);
      } else if (bs.phase !== 'traveling') {
        elapsedEl.textContent = formatBattleClock(bs.elapsed_ms);
      }
    }
  }

  function updateStatusFromBattleMsg() {
    const bs = ctx.getBattleState();
    const container = ctx.getContainer();

    const defenderEl = container.querySelector('#battle-defender');
    const attackerEl = container.querySelector('#battle-attacker');
    if (defenderEl) defenderEl.textContent = bs.defender_name || '-';
    if (attackerEl) {
      const armyName = bs.attacker_army_name || escHtml(bs.attacker_name || '-');
      const username = bs.attacker_username;
      attackerEl.innerHTML = username ? `${armyName} (${escHtml(username)})` : armyName;
    }

    let statusText = 'Waiting...';
    if (bs.phase === 'traveling') statusText = '🚶 Traveling';
    else if (bs.phase === 'in_siege') statusText = '🛡 Siege';
    else if (bs.phase === 'in_battle') statusText = '⚔ Battle';
    else if (bs.phase === 'finished') statusText = '✓ Complete';
    updateStatus(statusText);

    const fightNowItem = container.querySelector('#fight-now-item');
    if (fightNowItem) {
      const showFightNow =
        ctx.getPendingAttackId() !== null &&
        ctx.getPendingAttackId() !== ctx.getFightSentAttackId?.() &&
        bs.phase === 'in_siege' &&
        ctx.getSpectateUid() == null;
      fightNowItem.style.display = showFightNow ? '' : 'none';
    }

    _updateNextWaveDisplay();
  }

  function _updateNextWaveDisplay() {
    const bs = ctx.getBattleState();
    const container = ctx.getContainer();
    const nextWaveEl = container.querySelector('#battle-next-wave');
    if (!nextWaveEl) return;

    if (bs.phase === 'traveling') {
      // Before battle: show army arrival ETA from the attack summary
      const st = ctx.getSt();
      const attackSummary =
        (st.summary?.attacks_incoming || []).find(
          (a) => a.attack_id === ctx.getPendingAttackId()
        ) ||
        (st.summary?.attacks_outgoing || []).find(
          (a) => a.attack_id === ctx.getPendingAttackId()
        );
      const etaSec = attackSummary?.eta_seconds ?? null;
      if (etaSec !== null) bs.eta_seconds = etaSec;
      const wi = bs.wave_info;
      if (wi && etaSec !== null) {
        nextWaveEl.textContent = `Next Wave (${wi.wave_index}/${wi.total_waves}): ${wi.critter_count}× ${wi.critter_name}, eta: ${Math.ceil(etaSec)}s`;
      } else if (etaSec !== null) {
        nextWaveEl.textContent = `Arriving in ${Math.ceil(etaSec)}s`;
      } else {
        nextWaveEl.textContent = '-';
      }
      return;
    }

    // Siege / in_battle: smooth client-side countdown using server eta_ms + elapsed time since receipt
    nextWaveEl.textContent = nextWaveText(bs.phase, _waveInfoSnapshot, bs.time_since_start_s, performance.now());
  }

  // ── Summary overlay ───────────────────────────────────────

  function showSummary(msg) {
    const container = ctx.getContainer();
    const overlay = container.querySelector('#battle-summary');
    const title = container.querySelector('#summary-title');
    const content = container.querySelector('#summary-content');

    const won = msg.defender_won || false;
    title.textContent = won ? '🛡 Defender Victory' : '⚔ Attacker Victory';
    title.style.color = won ? 'var(--green, #4caf50)' : 'var(--red, #d32f2f)';

    const st = ctx.getSt();
    const bs = ctx.getBattleState();
    const catalog = st?.items?.catalog || {};
    const { bodyHtml } = buildBattleSummaryHtml(msg, catalog, {
      myUid: st?.auth?.uid,
      defenderUid: bs.defender_uid,
      defenderName: bs.defender_name,
    });
    content.innerHTML = bodyHtml;

    const feedbackRow = container.querySelector('#summary-feedback-row');
    if (feedbackRow) feedbackRow.remove();


    overlay.style.display = 'flex';
  }

  function setFakeWaveInfo(wi) {
    _waveInfoSnapshot = wi ? { wave_info: wi, receivedAt: performance.now() } : null;
    _updateNextWaveDisplay();
  }

  return {
    spawnFlyingIcon,
    onBattleStatus,
    onBattleSetup,
    onStructureUpdate,
    onBattleUpdate,
    onBattleSummary,
    startStatusLoop,
    stopStatusLoop,
    updateStatus,
    updateStatusPanel,
    updateStatusFromBattleMsg,
    setFakeWaveInfo,
    showSummary,
  };
}
