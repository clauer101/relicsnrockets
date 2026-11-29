/**
 * Dashboard view — empire summary overview.
 *
 * Displays: resources, citizens, build/research queue status,
 * army count, effects, artifacts.
 */

import { eventBus } from '../events.js';
import { pageTitle } from '../lib/page_title.js';
import { formatEffect, fmtNumber } from '../i18n.js';
import { fmtEffectRow, fmtEffectValue, fmtEffectLabel, fmtEffectsInline, fmtTrophyCondition, fmtTrophyProgress, showIconLegend, EMPIRE_ROW_ACTION_BTN_STYLE } from '../lib/format.js';
import { escHtml } from '../lib/html.js';
import { rest } from '../rest.js';
import { calcBuildSpeed, calcResearchSpeed } from '../lib/speed.js';
import { isGameFrozen } from '../lib/game_state.js';
import { sortIncoming } from '../lib/attacks.js';
/** @type {import('../api.js').ApiClient} */
let api;
/** @type {import('../state.js').StateStore} */
let st;
/** @type {HTMLElement} */
let container;
let _unsub = [];
/** @type {Array|null} cached empire list */
let _empiresData = null;
/** @type {Array|null} cached trophy list */
let _trophiesData = null;
let _onLeaderUpdated = null;
let _empiresTimer = null;
let _tickTimer = null;
let _tickData = null;
let _tickTs = null;
let _rafId = null;

// Live resource counter — runs independently of server polls
const _liveRes = { gold: 0, culture: 0 };
const _liveRate = { gold: 0, culture: 0 }; // per hour
let _liveTimer = null;

const _ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];
function _toRoman(n) {
  return _ROMAN[n] || String(n);
}

function init(el, _api, _state) {
  container = el;
  api = _api;
  st = _state;
  container.addEventListener('click', e => {
    if (e.target.closest('.icon-legend-trigger')) showIconLegend();
  });

  container.innerHTML = `
    <div id="dashboard-content">
      <div class="empty-state"><div class="empty-icon">◈</div><p>Loading empire data…</p></div>
    </div>
    <div id="empires-section" style="margin-top:8px"></div>
    <div id="trophies-section" style="margin-top:8px"></div>
  `;
}

function enter() {
  pageTitle.set('🏰 Empire Status', {
    id: 'status-effects-btn', title: 'Show production details',
    onClick: () => { if (st.summary) _showProductionOverlay(st.summary); },
  });
  // Register listeners first
  _unsub.push(eventBus.on('state:summary', render));
  _unsub.push(
    eventBus.on('state:items', () => {
      if (st.summary) render(st.summary);
    })
  );

  // Render immediately if summary already exists
  // (avoids race condition if event fired before listener was added)
  if (st.summary) {
    render(st.summary);
  } else {
    // Otherwise fetch it
    refresh();
  }

  // Ensure items are loaded (if not already)
  if (!st.items) {
    rest.getItems().catch((err) => console.error('[dashboard] getItems failed:', err));
  }

  // Load empire rankings and poll for new players every 30s
  refreshEmpires();
  _empiresTimer = setInterval(refreshEmpires, 30_000);

  // Load trophies on enter; re-load when a new trophy is awarded
  refreshTrophies();
  _unsub.push(eventBus.on('trophy_awarded', () => refreshTrophies()));
}

function leave() {
  _unsub.forEach((fn) => fn());
  _unsub = [];
  _empiresData = null;
  _trophiesData = null;
  if (_empiresTimer) {
    clearInterval(_empiresTimer);
    _empiresTimer = null;
  }
  if (_tickTimer) {
    clearInterval(_tickTimer);
    _tickTimer = null;
  }
  if (_rafId) {
    cancelAnimationFrame(_rafId);
    _rafId = null;
  }
  if (render._stopRaf) {
    render._stopRaf();
    render._stopRaf = null;
  }
  if (_liveTimer) {
    clearInterval(_liveTimer);
    _liveTimer = null;
  }
  _tickData = null;
  _tickTs = null;
}

async function refresh() {
  try {
    const summary = await rest.getSummary();
    st.setSummary(summary);
  } catch (err) {
    if (err.message.includes('Unauthorized')) return; // router already redirects to login
    container.querySelector('#dashboard-content').innerHTML =
      `<div class="error-msg">Failed to load: ${err.message}</div>`;
  }
}

async function refreshEmpires() {
  try {
    const [resp, spyResp] = await Promise.all([rest.getEmpires(), rest.getSpyReports()]);
    _empiresData = resp.empires || [];
    st.setSpyReports(spyResp.reports || []);
    if (_onLeaderUpdated) _onLeaderUpdated();
    const sec = container.querySelector('#empires-section');
    if (sec) {
      const scrollEl = sec.querySelector('#empires-scroll');
      const scrollTop = scrollEl ? scrollEl.scrollTop : 0;
      sec.innerHTML = renderEmpiresSection(_empiresData);
      const newScrollEl = sec.querySelector('#empires-scroll');
      if (newScrollEl && scrollTop > 0) newScrollEl.scrollTop = scrollTop;
    }
    bindEmpiresEvents();

    // Re-render attack lists now that empire names are known
    const summary = st.summary;
    if (summary) {
      const incEl = container.querySelector('#attacks-incoming-list');
      const outEl = container.querySelector('#attacks-outgoing-list');
      if (incEl) {
        const inc = sortIncoming(summary.attacks_incoming || []);
        incEl.innerHTML = inc.length
          ? inc.map((a) => _attackEntry(a, 'in')).join('')
          : `<div style="color:#666;font-size:0.85em;padding:2px 0">No incoming attacks</div>`;
      }
      if (outEl) {
        const out = sortIncoming(summary.attacks_outgoing || []);
        outEl.innerHTML = out.length
          ? out.map((a) => _attackEntry(a, 'out')).join('')
          : `<div style="color:#666;font-size:0.85em;padding:2px 0">No outgoing attacks</div>`;
      }
      _bindAttackEntryClicks(container.querySelector('#dashboard-content'));
    }
  } catch (err) {
    console.error('[dashboard] getEmpires failed:', err);
  }
}

function render(data) {
  const el = container.querySelector('#dashboard-content');
  if (!data) {
    el.innerHTML =
      '<div class="empty-state"><div class="empty-icon">◈</div><p>No empire data available</p></div>';
    return;
  }
  const r = data.resources || {};
  const armyEnabled = (data.effects?.enable_army ?? 0) > 0;

  const price = data.citizen_price;
  el.innerHTML = `
    <div class="dashboard-3col">

      <div class="panel">
        <div class="panel-header">Resources</div>
        <div class="panel-row"><span class="label">💰 Gold</span><span class="value"><span data-live-res="gold">${fmt(r.gold)}</span> <span style="color:#888;font-size:0.85em">(+${fmtPerH(calcIncome('gold', data.effects, data.citizens, data.citizen_effect, data.base_gold, r.gold, data.building_gold_modifier))})</span></span></div>
        <div class="panel-row"><span class="label">🎭 Culture</span><span class="value"><span data-live-res="culture">${fmt(r.culture)}</span> <span style="color:#888;font-size:0.85em">(+${fmtPerH(calcIncome('culture', data.effects, data.citizens, data.citizen_effect, data.base_culture))})</span></span></div>
        <div class="panel-row"><span class="label">❤️ Life</span><span class="value">${Math.floor(r.life ?? data.life ?? 0)} / ${Math.floor(data.max_life ?? 0)} <span style="color:#888;font-size:0.85em">(+${fmtPerH(calcIncome('life', data.effects, data.citizens, data.citizen_effect, 0))})</span></span></div>
        <div style="border-top:1px solid var(--border-color);margin:8px 0 4px"></div>
        <div class="panel-header" style="margin-bottom:4px">Citizens</div>
        ${renderCitizens(data.citizens)}
        <div class="panel-row" style="border-top: 1px solid var(--border-color); margin-top: 4px; padding-top: 4px;">
          <span class="label">Next citizen</span>
          <span class="value">${fmt(price)} Culture</span>
        </div>
        ${(r.culture ?? 0) >= price ? `<div class="panel-row"><button id="buy-citizen-btn">Grow Settlement</button></div>` : ''}
        <div class="panel-row" id="buy-citizen-msg"></div>
      </div>

      <div class="panel">
        ${(() => {
          const arts = data.artifacts || [];
          if (!arts.length) return '';
          const catalog = st?.items?.catalog || {};
          const protectedMap = data.artifact_protected || {};
          const badges = arts
            .map((iid) => {
              const name = catalog[iid]?.name || iid;
              const type = catalog[iid]?.type || 'normal';
              const glowStyle = protectedMap[iid] ? ' style="box-shadow:0 0 8px 2px #4fc3f7,0 0 2px #4fc3f7;border-color:#4fc3f7;"' : '';
              return `<span class="art-badge art-badge-${type} art-badge-clickable" data-iid="${iid}"${glowStyle}>⚜ ${name}</span>`;
            })
            .join('');
          return `<div class="panel-header">Artifacts</div><div class="art-badge-list">${badges}</div><div style="border-top:1px solid var(--border-color);margin:8px 0 4px"></div>`;
        })()}
        <div class="panel-header">Incoming</div>
        <div id="attacks-incoming-list">${(() => {
          const inc = sortIncoming(data.attacks_incoming || []);
          if (!inc.length)
            return `<div style="color:#666;font-size:0.85em;padding:2px 0">No incoming attacks</div>`;
          return inc.map((a) => _attackEntry(a, 'in')).join('');
        })()}</div>

        <div class="panel-header" style="margin-top:8px">Outgoing</div>
        <div id="attacks-outgoing-list">${(() => {
          const out = sortIncoming(data.attacks_outgoing || []);
          if (!out.length)
            return `<div style="color:#666;font-size:0.85em;padding:2px 0">No outgoing attacks</div>`;
          return out.map((a) => _attackEntry(a, 'out')).join('');
        })()}</div>

        <div style="border-top:1px solid var(--border-color);margin:8px 0 4px"></div>
        <div class="panel-header">Research</div>
        ${(() => {
          const iid = data.research_queue;
          if (!iid) return `<div style="color:#666;font-size:0.85em;padding:2px 0">idle</div>`;
          const remaining = data.knowledge?.[iid] ?? 0;
          const effort = st?.items?.knowledge?.[iid]?.effort || 0;
          const itemName = st?.items?.knowledge?.[iid]?.name || iid;
          const researchMultiplier = calcResearchSpeed(data);
          const wallSecs = researchMultiplier > 0 ? remaining / researchMultiplier : remaining;
          const wallTotal = researchMultiplier > 0 ? effort / researchMultiplier : effort;
          const pct = effort > 0 ? Math.max(0, Math.min(100, (1 - remaining / effort) * 100)) : 0;
          return `
            <div class="panel-row"><span class="label">🔬 ${itemName}</span><span class="value" style="font-size:0.85em" data-queue-cd="research" data-remain="${wallSecs.toFixed(2)}" data-pct-start="${pct.toFixed(2)}" data-wall-total="${wallTotal.toFixed(2)}">${_fmtSecs(wallSecs)}</span></div>
            <div style="background:var(--border-color,#333);border-radius:3px;height:6px;margin:2px 0 4px">
              <div data-queue-bar="research" style="background:#ffa726;width:${pct.toFixed(1)}%;height:100%;border-radius:3px;transition:width .5s"></div>
            </div>`;
        })()}

        <div class="panel-header" style="margin-top:6px">Building</div>
        ${(() => {
          const iid = data.build_queue;
          if (!iid) return `<div style="color:#666;font-size:0.85em;padding:2px 0">idle</div>`;
          const remaining = data.buildings?.[iid] ?? 0;
          const effort = st?.items?.buildings?.[iid]?.effort || 0;
          const itemName = st?.items?.buildings?.[iid]?.name || iid;
          const buildMultiplier = calcBuildSpeed(data);
          const wallSecs = buildMultiplier > 0 ? remaining / buildMultiplier : remaining;
          const wallTotal = buildMultiplier > 0 ? effort / buildMultiplier : effort;
          const pct = effort > 0 ? Math.max(0, Math.min(100, (1 - remaining / effort) * 100)) : 0;
          const siegeCount = (data.attacks_incoming || []).filter((a) => a.phase === 'in_siege').length;
          const siegeStyle = siegeCount > 0 ? 'color:#ef5350;cursor:pointer;' : '';
          const siegePrefix = siegeCount > 0 ? '⚠ ' : '';
          const siegeAttr = siegeCount > 0 ? ' data-siege-build-warning' : '';
          return `
            <div class="panel-row"><span class="label">🔨 ${itemName}</span><span class="value" style="font-size:0.85em;${siegeStyle}" data-queue-cd="build" data-remain="${wallSecs.toFixed(2)}" data-pct-start="${pct.toFixed(2)}" data-wall-total="${wallTotal.toFixed(2)}"${siegeAttr}>${siegePrefix}${_fmtSecs(wallSecs)}</span></div>
            <div style="background:var(--border-color,#333);border-radius:3px;height:6px;margin:2px 0 4px">
              <div data-queue-bar="build" style="background:#4fc3f7;width:${pct.toFixed(1)}%;height:100%;border-radius:3px;transition:width .5s"></div>
            </div>`;
        })()}
      </div>

      ${renderRulerTile(data.ruler, st?.items?.rulers, data.effects)}

    </div>
  `;
  const btn = el.querySelector('#buy-citizen-btn');
  if (btn) {
    btn.onclick = async () => {
      btn.disabled = true;
      const msgEl = el.querySelector('#buy-citizen-msg');
      msgEl.textContent = '';
      try {
        const resp = await rest.upgradeCitizen();
        if (resp.success) {
          msgEl.textContent = '✓ Citizen acquired!';
          msgEl.style.color = 'var(--success)';
          await new Promise((r) => setTimeout(r, 2000));
          await refresh();
        } else if (resp.error) {
          msgEl.textContent = `✗ ${resp.error}`;
          msgEl.style.color = 'var(--danger)';
        }
      } catch (err) {
        msgEl.textContent = `✗ ${err.message}`;
        msgEl.style.color = 'var(--danger)';
      }
      btn.disabled = false;
    };
  }

  // Bind artifact badge clicks
  el.querySelectorAll('.art-badge-clickable').forEach((badge) => {
    badge.addEventListener('click', () => _showArtifactOverlay(badge.dataset.iid));
  });

  // Bind siege build-time warning click
  el.querySelector('[data-siege-build-warning]')?.addEventListener('click', () => _showSiegeBuildOverlay(data));

  // Replace old citizen-btn handler with slider init
  _initCitizenSlider(el, data);

  // citizenPrice entfernt, Preis kommt vom Backend

  // Ruler tile (has ruler) — click to open detail view
  el.querySelector('.ruler-panel-clickable')?.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    window.location.hash = '#ruler';
  });

  // Ruler tile (no ruler chosen) — whole tile + button opens overlay
  el.querySelector('.ruler-panel-choose')?.addEventListener('click', () =>
    showChooseRulerOverlay(st?.items?.rulers)
  );

  // Bind ruler skill-up buttons
  el.querySelectorAll('.ruler-skill-up-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const resp = await rest.rulerSkillUp(btn.dataset.skill);
        if (resp?.success) {
          await refresh();
        } else {
          btn.disabled = false;
          alert(resp?.error || 'Could not upgrade skill');
        }
      } catch (err) {
        btn.disabled = false;
        alert(err.message);
      }
    });
  });

  // Bind empire list events (attack buttons, refresh)
  bindEmpiresEvents();

  // Snapshot for client-side countdown ticking
  _tickData = data;
  _tickTs = Date.now();
  if (!_tickTimer) _tickTimer = setInterval(_tick, 1000);

  // Update live counter base/rate from fresh server data and (re)start counter
  const r2 = data.resources || {};
  _liveRes.gold = r2.gold ?? 0;
  _liveRes.culture = r2.culture ?? 0;
  _liveRate.gold = calcIncome(
    'gold',
    data.effects,
    data.citizens,
    data.citizen_effect,
    data.base_gold,
    r2.gold,
    data.building_gold_modifier
  );
  _liveRate.culture = calcIncome(
    'culture',
    data.effects,
    data.citizens,
    data.citizen_effect,
    data.base_culture
  );
  _startLiveCounter();

  _bindAttackEntryClicks(el);
}

function _bindAttackEntryClicks(el) {
  if (!el) return;
  el.querySelectorAll('.attack-in-clickable').forEach((entry) => {
    entry.addEventListener('click', () => {
      const attackId = parseInt(entry.dataset.attackId, 10);
      const attackerUid = parseInt(entry.dataset.attackerUid, 10);
      st.pendingIncomingAttack = { attack_id: attackId, attacker_uid: attackerUid };
      window.location.hash = '#defense';
    });
  });

  el.querySelectorAll('.atk-watch-entry').forEach((entry) => {
    entry.addEventListener('click', () => {
      const attackId = parseInt(entry.dataset.attackId, 10);
      const defenderUid = parseInt(entry.dataset.defenderUid, 10);
      st.pendingSpectateAttack = { attack_id: attackId, defender_uid: defenderUid };
      window.location.hash = '#defense';
    });
  });
}

function _tick() {
  if (!_tickData || !_tickTs) return;
  if (isGameFrozen()) return;
  const el = container.querySelector('#dashboard-content');
  if (!el) return;
  const elapsedS = (Date.now() - _tickTs) / 1000;

  el.querySelectorAll('[data-atk-cd]').forEach((span) => {
    const remain = Math.max(0, parseFloat(span.dataset.remain) - elapsedS);
    span.textContent = _fmtSecs(remain);
    const total = parseFloat(span.dataset.total);
    if (total > 0) {
      const pct = Math.max(0, Math.min(100, (1 - remain / total) * 100));
      const bar = span.closest('.attack-entry')?.querySelector('[data-atk-bar]');
      if (bar) bar.style.width = pct.toFixed(1) + '%';
    }
  });

  el.querySelectorAll('[data-atk-battle-elapsed]').forEach((span) => {
    const elapsed = parseFloat(span.dataset.atkBattleElapsed) + elapsedS;
    span.textContent = '⚔ ' + _fmtSecs(elapsed);
  });

  el.querySelectorAll('[data-queue-cd]').forEach((span) => {
    const remain = Math.max(0, parseFloat(span.dataset.remain) - elapsedS);
    span.textContent = (span.hasAttribute('data-siege-build-warning') ? '⚠ ' : '') + _fmtSecs(remain);
    const wallTotal = parseFloat(span.dataset.wallTotal);
    if (wallTotal > 0) {
      const pct = Math.min(100, parseFloat(span.dataset.pctStart) + (elapsedS / wallTotal) * 100);
      const bar = el.querySelector(`[data-queue-bar="${span.dataset.queueCd}"]`);
      if (bar) bar.style.width = pct.toFixed(1) + '%';
    }
  });
}

function _startLiveCounter() {
  if (_liveTimer) return; // already running
  _liveTimer = setInterval(() => {
    if (isGameFrozen()) return; // resources frozen, display stays at snapshot
    _liveRes.gold += _liveRate.gold / 10;
    _liveRes.culture += _liveRate.culture / 10;
    const el = container.querySelector('#dashboard-content');
    if (!el) return;
    const goldSpan = el.querySelector('[data-live-res="gold"]');
    const cultSpan = el.querySelector('[data-live-res="culture"]');
    if (goldSpan) goldSpan.textContent = fmt(_liveRes.gold);
    if (cultSpan) cultSpan.textContent = fmt(_liveRes.culture);
  }, 100);
}

async function _showProductionOverlay(data) {
  // Remove any existing overlay
  document.querySelector('.prod-overlay')?.remove();

  const effects = data.effects || {};
  const citizens = data.citizens || {};
  const citizenEffect = data.citizen_effect || 0;
  const rulerName = data.ruler?.name || '';

  // Show overlay shell immediately, populate after fetch
  const overlay = document.createElement('div');
  overlay.className = 'prod-overlay';
  overlay.innerHTML = `<div class="prod-overlay-box"><button class="prod-overlay-close" title="Close">✕</button><div style="color:#888;padding:20px">Loading…</div></div>`;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.classList.contains('prod-overlay-close')) overlay.remove();
  });
  document.body.appendChild(overlay);

  let effectSources = {};
  try {
    effectSources = await rest.getEffectSources();
  } catch (_) { /* render with empty sources */ }

  function section(title, html) {
    return `<div class="prod-overlay-section"><div class="prod-overlay-title">${title}</div>${html}</div>`;
  }

  const rallyActive = data.end_rally?.active;
  const goldHtml = renderResourceIncome('gold', effectSources, effects, citizens, citizenEffect, data.base_gold, rulerName, rallyActive, data.resources?.gold, data.building_gold_modifier, (data.completed_buildings || []).length);
  const cultureHtml = renderResourceIncome('culture', effectSources, effects, citizens, citizenEffect, data.base_culture, rulerName, rallyActive);
  const lifeHtml = renderResourceIncome('life', effectSources, effects, citizens, citizenEffect, 0, rulerName, rallyActive);
  const siegeArmyCount = (data.attacks_incoming || []).filter(a => a.phase === 'in_siege').length;
  const buildHtml = renderBuildSpeed(effectSources, effects, data.base_build_speed, rulerName, siegeArmyCount, data.base_siege_construction_speed_per_army_modifier);
  const researchHtml = renderResearchSpeed(effectSources, effects, citizens, citizenEffect, data.base_research_speed, rulerName);
  const restoreHtml = renderRestoreLife(effectSources, effects, data.base_restore_life ?? 1, rulerName);

  const box = overlay.querySelector('.prod-overlay-box');
  box.innerHTML = `
    <button class="prod-overlay-close" title="Close">✕</button>
    <div style="font-weight:bold;font-size:1.05em;margin-bottom:12px">Production Details</div>
    ${section('<span style="color:#FFD700">● Gold Income</span>', goldHtml)}
    ${section('<span style="color:#ffa726">● Culture Income</span>', cultureHtml)}
    ${section('<span style="color:#90ee90">● Life Regen</span>', lifeHtml)}
    ${section('<span style="color:#4fc3f7">● Construction Speed</span>', buildHtml)}
    ${section('<span style="color:#ffa726">● Research Speed</span>', researchHtml)}
  `;
  box.addEventListener('click', (e) => {
    if (e.target.classList.contains('prod-overlay-close')) overlay.remove();
  });
}

/**
 * Ruler picker. Browsing is always non-destructive: nothing is sent to the
 * server until the player presses the confirm button, so Cancel, the ✕ and a
 * backdrop click all leave the current ruler untouched.
 *
 * @param {object} rulersCatalog  ruler defs, keyed by iid
 * @param {Function|null} onSuccess  called after a successful pick
 * @param {{replace?: boolean}} opts  `replace: true` when the empire already
 *   has a ruler — confirming then swaps it via a single atomic call and warns
 *   about the XP reset up front.
 */
export function showChooseRulerOverlay(rulersCatalog, onSuccess = null, opts = {}) {
  document.querySelector('.choose-ruler-overlay')?.remove();
  if (!rulersCatalog) return;
  const isReplace = !!opts.replace;
  const confirmLabel = isReplace ? 'Replace Ruler' : 'Choose';
  const warningHtml = isReplace
    ? `<div style="background:rgba(239,83,80,0.1);border:1px solid rgba(239,83,80,0.4);border-radius:4px;padding:8px 12px;margin-bottom:12px;font-size:0.82em;line-height:1.5;color:#ef9a9a">
         Replacing your ruler <strong>permanently resets XP, level and all skill points</strong>,
         and any army wave using your current ruler is switched back to Slaves.
         Nothing changes until you press “${confirmLabel}”.
       </div>`
    : '';

  const rulers = Object.entries(rulersCatalog);
  if (!rulers.length) return;

  // Start with first ruler selected
  let selectedIid = rulers[0][0];

  function _skillEffectLines(skill) {
    const lvl0 = skill?.levels?.[0] || {};
    return Object.entries(lvl0).map(([k, v]) => {
      const label = formatEffect(k, v).replace(/ \(.*\)$/, '');
      const val = fmtEffectValue(k, v);
      return `<div style="font-size:0.7em;color:#81c784;margin-top:1px">${label}: <span style="color:#a5d6a7">${val}</span></div>`;
    }).join('');
  }

  function _rulerCardHtml(iid, def) {
    const splash = def.splash || '';
    const skills = ['q', 'w', 'e', 'r'];
    const skillRows = skills.map((sk) => {
      const s = def.skills?.[sk];
      if (!s || !s.name) return '';
      const effects = _skillEffectLines(s);
      return `<div style="margin-top:5px">
        <div style="font-size:0.78em;color:#ccc;font-weight:600">${s.name}</div>
        ${s.description ? `<div style="font-size:0.73em;color:#888;line-height:1.3;margin-top:1px">${s.description}</div>` : ''}
        ${effects}
      </div>`;
    }).join('');

    const c = def.critter;
    const combatHtml = c ? `
      <div style="border-top:1px solid rgba(255,255,255,0.1);margin-top:7px;padding-top:6px;display:grid;grid-template-columns:1fr 1fr;gap:2px 8px">
        <div style="font-size:0.7em;color:#aaa">❤ HP</div><div style="font-size:0.7em;color:#ddd">${c.health_min}</div>
        <div style="font-size:0.7em;color:#aaa">🛡 Armour</div><div style="font-size:0.7em;color:#ddd">${c.armour_min}</div>
        <div style="font-size:0.7em;color:#aaa">⚡ Speed</div><div style="font-size:0.7em;color:#ddd">${c.speed_min}</div>
        <div style="font-size:0.7em;color:#aaa">⚔ Damage</div><div style="font-size:0.7em;color:#ddd">${c.damage_min}</div>
      </div>` : '';

    return `
      <div class="ruler-choice-card" data-iid="${iid}" style="cursor:pointer;border:2px solid transparent;border-radius:8px;overflow:hidden;transition:border-color .15s;flex:0 0 260px;width:260px;position:relative;background:var(--panel-bg,#1a1a2a);scroll-snap-align:center">
        ${splash ? `<img src="${splash}" style="width:100%;display:block" alt="">` : ''}
        <div style="position:absolute;bottom:0;left:0;right:0;padding:10px 10px 8px;background:linear-gradient(to bottom,rgba(0,0,0,0) 0%,rgba(0,0,0,0.7) 25%,rgba(0,0,0,0.92) 100%)">
          <div style="font-weight:700;font-size:0.9em;color:#fff;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${def.name || iid}</div>
          <div style="border-top:1px solid rgba(255,255,255,0.12);padding-top:5px">${skillRows}</div>
          ${combatHtml}
          ${def.description ? `<div style="font-size:0.75em;color:#bbb;line-height:1.4;margin-top:7px;padding-top:6px;border-top:1px solid rgba(255,255,255,0.08)">${def.description}</div>` : ''}
        </div>
      </div>`;
  }

  // Mobile: show one card at a time with prev/next buttons — no swipe/scroll conflict
  const isMobile = () => window.innerWidth < 900;
  let mobileIdx = rulers.findIndex(([iid]) => iid === selectedIid);
  if (mobileIdx < 0) mobileIdx = 0;

  function _buildOverlayHtml() {
    if (isMobile()) {
      const [iid, def] = rulers[mobileIdx];
      const splash = def.splash || '';
      const skills = ['q', 'w', 'e', 'r'];
      const skillRows = skills.map((sk) => {
        const s = def.skills?.[sk];
        if (!s || !s.name) return '';
        const effects = _skillEffectLines(s);
        return `<div style="margin-top:4px">
          <div style="display:flex;gap:6px;align-items:baseline">
            <span style="font-size:0.78em;color:#ffa726;font-weight:700;white-space:nowrap">${s.name}</span>
            ${s.description ? `<span style="font-size:0.73em;color:#888;line-height:1.3">${s.description}</span>` : ''}
          </div>
          ${effects}
        </div>`;
      }).join('');
      const dots = rulers.map((_, i) =>
        `<span data-dot="${i}" style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${i === mobileIdx ? '#ffa726' : '#555'};cursor:pointer;transition:background .2s"></span>`
      ).join('');
      return `
        <div style="position:fixed;inset:0;display:flex;flex-direction:column;background:#000;z-index:1000;border-radius:12px;overflow:hidden;box-shadow:0 0 0 2px rgba(255,255,255,0.08),0 8px 32px rgba(0,0,0,0.8)">
          ${splash ? `<img src="${splash}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:top;opacity:0.7" alt="">` : ''}
          <div style="position:absolute;inset:0;background:linear-gradient(to bottom,rgba(0,0,0,0.5) 0%,rgba(0,0,0,0) 30%,rgba(0,0,0,0) 50%,rgba(0,0,0,0.85) 100%)"></div>

          <button class="prod-overlay-close" title="Close" style="position:absolute;top:12px;right:12px;z-index:2;background:rgba(0,0,0,0.5);border:none;color:#fff;font-size:1.2em;width:34px;height:34px;border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center">✕</button>

          <div style="position:absolute;top:12px;left:0;right:0;text-align:center;z-index:2;font-size:0.8em;color:rgba(255,255,255,0.5);letter-spacing:1px;text-transform:uppercase">Choose Your Ruler</div>

          <div style="position:absolute;bottom:0;left:0;right:0;z-index:2;padding:16px 16px 20px">
            <div style="font-weight:700;font-size:1.3em;color:#fff;margin-bottom:8px">${def.name || iid}</div>
            ${warningHtml}
            <div style="font-size:0.82em">${skillRows}</div>
            <div style="display:flex;justify-content:center;gap:8px;margin-top:12px">${dots}</div>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;gap:8px">
              <button id="ruler-prev" style="background:rgba(255,255,255,0.15);color:#fff;border:1px solid rgba(255,255,255,0.3);border-radius:4px;padding:8px 18px;cursor:pointer;font-size:1.2em;backdrop-filter:blur(4px)">‹</button>
              <div style="display:flex;gap:8px">
                <button id="ruler-choose-cancel" style="background:rgba(0,0,0,0.5);color:#ccc;border:1px solid #555;border-radius:4px;padding:8px 18px;cursor:pointer;backdrop-filter:blur(4px)">Cancel</button>
                <button id="ruler-choose-confirm" style="background:#ffa726;color:#111;border:none;border-radius:4px;padding:8px 18px;font-weight:700;cursor:pointer">${confirmLabel}</button>
              </div>
              <button id="ruler-next" style="background:rgba(255,255,255,0.15);color:#fff;border:1px solid rgba(255,255,255,0.3);border-radius:4px;padding:8px 18px;cursor:pointer;font-size:1.2em;backdrop-filter:blur(4px)">›</button>
            </div>
            <div id="ruler-choose-error" style="color:#ef9a9a;font-size:0.85em;margin-top:8px;min-height:1em;text-align:center"></div>
          </div>
        </div>`;
    }
    return `
      <div class="prod-overlay-box" style="max-width:min(98vw,1600px);width:98vw;max-height:92vh;overflow-y:auto">
        <button class="prod-overlay-close" title="Close">✕</button>
        <div style="font-weight:bold;font-size:1.05em;margin-bottom:14px">${isReplace ? 'Replace Your Ruler' : 'Choose Your Ruler'}</div>
        ${warningHtml}
        <div style="display:flex;align-items:center;gap:8px">
          <button id="ruler-carousel-prev" style="flex:0 0 auto;background:rgba(255,255,255,0.1);border:1px solid rgba(255,255,255,0.2);color:#fff;font-size:2em;line-height:1;width:40px;height:60px;border-radius:6px;cursor:pointer">&#8249;</button>
          <div id="ruler-cards-track" style="flex:1;overflow-x:auto;scrollbar-width:none;scroll-snap-type:x mandatory">
            <div id="ruler-cards" style="display:flex;flex-direction:row;gap:10px;align-items:stretch;flex-wrap:nowrap">
              ${rulers.map(([iid, def]) => _rulerCardHtml(iid, def)).join('')}
            </div>
          </div>
          <button id="ruler-carousel-next" style="flex:0 0 auto;background:rgba(255,255,255,0.1);border:1px solid rgba(255,255,255,0.2);color:#fff;font-size:2em;line-height:1;width:40px;height:60px;border-radius:6px;cursor:pointer">&#8250;</button>
        </div>
        <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:10px">
          <button id="ruler-choose-cancel" style="background:#333;color:#ccc;border:none;border-radius:4px;padding:7px 18px;cursor:pointer">Cancel</button>
          <button id="ruler-choose-confirm" style="background:#ffa726;color:#111;border:none;border-radius:4px;padding:7px 18px;font-weight:700;cursor:pointer">${confirmLabel}</button>
        </div>
        <div id="ruler-choose-error" style="color:#e57373;font-size:0.85em;margin-top:8px;min-height:1em"></div>
      </div>`;
  }

  const overlay = document.createElement('div');
  overlay.className = 'choose-ruler-overlay prod-overlay';

  function _rebuildOverlay() {
    overlay.innerHTML = _buildOverlayHtml();
    selectedIid = rulers[mobileIdx][0];
    _updateSelection();
    _bindOverlayEvents();
    requestAnimationFrame(() => {
      const track = overlay.querySelector('#ruler-cards-track');
      const card = track?.querySelector(`.ruler-choice-card[data-iid="${selectedIid}"]`);
      if (!track || !card) return;
      // Scroll so the selected card is centered in the track
      const offset = card.offsetLeft - (track.clientWidth / 2) + (card.offsetWidth / 2);
      track.scrollLeft = offset;
    });
  }

  function _updateSelection() {
    overlay.querySelectorAll('.ruler-choice-card').forEach((card) => {
      card.style.borderColor = card.dataset.iid === selectedIid ? '#ffa726' : 'transparent';
      card.style.background = card.dataset.iid === selectedIid ? 'rgba(255,167,38,0.08)' : '';
    });
  }

  function _bindOverlayEvents() {
    const track = overlay.querySelector('#ruler-cards-track');
    const cardScrollWidth = () => {
      const card = track?.querySelector('.ruler-choice-card');
      return card ? card.getBoundingClientRect().width + 10 : 230;
    };
    overlay.querySelector('#ruler-carousel-prev')?.addEventListener('click', () =>
      track?.scrollBy({ left: -cardScrollWidth(), behavior: 'smooth' })
    );
    overlay.querySelector('#ruler-carousel-next')?.addEventListener('click', () =>
      track?.scrollBy({ left: cardScrollWidth(), behavior: 'smooth' })
    );
    overlay.querySelector('#ruler-choose-cancel')?.addEventListener('click', () => overlay.remove());
    overlay.querySelector('#ruler-choose-confirm')?.addEventListener('click', async () => {
      const btn = overlay.querySelector('#ruler-choose-confirm');
      const errEl = overlay.querySelector('#ruler-choose-error');
      btn.disabled = true;
      errEl.textContent = '';
      try {
        // Destructive step happens here and nowhere else — see the doc comment
        // on showChooseRulerOverlay.
        const resp = isReplace
          ? await rest.changeRuler(selectedIid)
          : await rest.chooseRuler(selectedIid);
        if (resp?.success) { overlay.remove(); await (onSuccess ? onSuccess() : refresh()); }
        else { errEl.textContent = resp?.error || 'Could not choose ruler'; btn.disabled = false; }
      } catch (err) { errEl.textContent = err.message; btn.disabled = false; }
    });
    overlay.querySelector('#ruler-prev')?.addEventListener('click', () => {
      mobileIdx = Math.max(0, mobileIdx - 1); _rebuildOverlay();
    });
    overlay.querySelector('#ruler-next')?.addEventListener('click', () => {
      mobileIdx = Math.min(rulers.length - 1, mobileIdx + 1); _rebuildOverlay();
    });
    overlay.querySelectorAll('[data-dot]').forEach((dot) => {
      dot.addEventListener('click', () => { mobileIdx = parseInt(dot.dataset.dot, 10); _rebuildOverlay(); });
    });
    overlay.querySelectorAll('.ruler-choice-card').forEach((card) => {
      card.addEventListener('click', () => { selectedIid = card.dataset.iid; _updateSelection(); });
    });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.classList.contains('prod-overlay-close')) overlay.remove();
    });
  }

  _rebuildOverlay();
  document.body.appendChild(overlay);

  const _onResize = () => _rebuildOverlay();
  window.addEventListener('resize', _onResize);
  const origRemove = overlay.remove.bind(overlay);
  overlay.remove = () => { window.removeEventListener('resize', _onResize); origRemove(); };
}

function _showArtifactOverlay(iid) {
  document.querySelector('.art-detail-overlay')?.remove();

  const catalog = st?.items?.catalog || {};
  const a = catalog[iid] || {};
  const name = a.name || iid;
  const desc = a.description || '';
  const type = a.type || 'normal';
  const effects = a.effects || {};
  const sprite = a.image ? '/' + a.image : null;
  const typeColor = type === 'legendary' ? '#ab47bc' : '#c9a84c';

  const effectRows = Object.entries(effects)
    .map(([k, v]) => `<div class="panel-row"><span class="label" style="color:#aaa">${fmtEffectLabel(k)}:</span><span class="value">${fmtEffectValue(k, v)}</span></div>`)
    .join('');

  const bgStyle = sprite
    ? `background-image:linear-gradient(to bottom,rgba(14,14,22,0.15) 0%,rgba(14,14,22,0.7) 55%,rgba(14,14,22,0.88) 100%),url('${sprite}');background-size:cover;background-position:center top;background-repeat:no-repeat;`
    : '';

  const overlay = document.createElement('div');
  overlay.className = 'art-detail-overlay prod-overlay';
  overlay.style.alignItems = 'center';
  overlay.innerHTML = `
    <div class="prod-overlay-box" style="${bgStyle}max-width:380px">
      <button class="prod-overlay-close" title="Close">✕</button>
      <div style="color:${typeColor};font-size:1.1em;font-weight:700;margin-bottom:4px">⚜ ${name}</div>
      <div style="font-size:11px;color:#666;font-family:monospace;margin-bottom:10px">${iid}</div>
      ${desc ? `<div style="color:#ccc;font-size:0.9em;margin-bottom:12px;line-height:1.5">${desc}</div>` : ''}
      ${effectRows ? `<div style="font-weight:600;font-size:0.78em;color:#888;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px">Effects</div>${effectRows}` : ''}
    </div>
  `;

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.classList.contains('prod-overlay-close')) {
      overlay.remove();
    }
  });

  document.body.appendChild(overlay);
}

function _showSiegeBuildOverlay(data) {
  document.querySelector('.siege-build-overlay')?.remove();

  const effects = data.effects || {};
  const attacks = data.attacks_incoming || [];
  const siegeCount = attacks.filter((a) => a.phase === 'in_siege').length;
  const baseSiegePerArmy = data.base_siege_construction_speed_per_army_modifier ?? 0.05;
  const resilienceModifier = effects.siege_construction_speed_per_army_modifier || 0;
  const effectivePerArmy = Math.max(0, baseSiegePerArmy - resilienceModifier);
  const maxCap = effects.max_siege_construction_speed_modifier || 0;
  const rawPenalty = siegeCount * effectivePerArmy;
  const isCapped = maxCap > 0 && rawPenalty > maxCap;
  const penalty = isCapped ? maxCap : rawPenalty;

  const baseBuildSpeed = data.base_build_speed ?? 1;
  const buildOffset = effects.build_speed_offset || 0;
  const buildModifier = effects.build_speed_modifier || 0;
  const unpenalizedSpeed = (baseBuildSpeed + buildOffset) * (1 + buildModifier);
  const penalizedSpeed = unpenalizedSpeed * (1 - penalty);

  const armyLabel = `${siegeCount} besieging arm${siegeCount !== 1 ? 'ies' : 'y'}`;

  const resilienceRow = resilienceModifier > 0
    ? `<div class="panel-row"><span class="label" style="color:#aaa">Resilience:</span><span class="value" style="color:#a5d6a7">−${(resilienceModifier * 100).toFixed(0)}%/army</span></div>`
    : '';

  const capRow = isCapped
    ? `<div class="panel-row"><span class="label" style="color:#aaa">Raw penalty:</span><span class="value" style="color:#ef9a9a">−${(rawPenalty * 100).toFixed(0)}%</span></div>
       <div class="panel-row"><span class="label" style="color:#aaa">Cap (era):</span><span class="value" style="color:#ef5350">−${(maxCap * 100).toFixed(0)}% (capped)</span></div>`
    : `<div class="panel-row"><span class="label" style="color:#aaa">Penalty:</span><span class="value" style="color:#ef5350">−${(penalty * 100).toFixed(0)}%</span></div>`;

  const overlay = document.createElement('div');
  overlay.className = 'siege-build-overlay prod-overlay';
  overlay.style.alignItems = 'center';
  overlay.innerHTML = `
    <div class="prod-overlay-box" style="max-width:360px;border-top:3px solid #ef5350;">
      <button class="prod-overlay-close" title="Close">✕</button>
      <div style="color:#ef5350;font-size:1.1em;font-weight:700;margin-bottom:10px">⚠ Build Speed Disrupted</div>
      <div style="color:#ccc;font-size:0.9em;line-height:1.5;margin-bottom:14px">
        Your empire is under siege. Besieging armies disrupt construction work and slow your builders.
      </div>

      <div style="font-weight:600;font-size:0.78em;color:#888;text-transform:uppercase;letter-spacing:1px;margin-bottom:8px">Siege Breakdown</div>
      <div class="panel-row"><span class="label" style="color:#aaa">Armies in siege:</span><span class="value" style="color:#ef5350;font-weight:600">${armyLabel}</span></div>
      <div class="panel-row"><span class="label" style="color:#aaa">Base per army:</span><span class="value" style="color:#ef9a9a">−${(baseSiegePerArmy * 100).toFixed(0)}%/army</span></div>
      ${resilienceRow}
      <div class="panel-row"><span class="label" style="color:#aaa">Effective per army:</span><span class="value" style="color:#ef9a9a">−${(effectivePerArmy * 100).toFixed(0)}%/army</span></div>
      <div style="border-top:1px solid #444;margin:8px 0"></div>
      ${capRow}

      <div style="border-top:1px solid #c62828;margin:10px 0 8px"></div>
      <div style="font-weight:600;font-size:0.78em;color:#888;text-transform:uppercase;letter-spacing:1px;margin-bottom:8px">Effect on Build Speed</div>
      <div class="panel-row"><span class="label" style="color:#aaa">Without siege:</span><span class="value" style="color:#4fc3f7"><s>${_fmtSpeedH(unpenalizedSpeed)}</s></span></div>
      <div class="panel-row"><span class="label" style="color:#ef5350;font-weight:700">Effective now:</span><span class="value" style="color:#ef5350;font-weight:700">${_fmtSpeedH(penalizedSpeed)}</span></div>

      <div style="border-top:1px solid #444;margin:10px 0 8px"></div>
      <div style="font-size:0.82em;color:#888;line-height:1.5">
        Build <strong style="color:#ccc">Town Guard</strong>, <strong style="color:#ccc">Work Shop</strong>,
        <strong style="color:#ccc">Guild</strong>, <strong style="color:#ccc">Parade Ground</strong> or
        <strong style="color:#ccc">High Court</strong> to reduce the siege disruption cap.
        End the siege phase early with the <em>End Siege</em> button in the Attacks panel.
      </div>
    </div>
  `;

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.classList.contains('prod-overlay-close')) {
      overlay.remove();
    }
  });

  document.body.appendChild(overlay);
}

// Returns { can: bool, muted: bool, hint: string|null }
// can=true: button active; muted=true: point available but level requirement not met
export function rulerSkillUpState(ruler, skill) {
  const level = ruler.level || 1;
  const totalPoints = (ruler.q || 0) + (ruler.w || 0) + (ruler.e || 0) + (ruler.r || 0);
  const hasPoint = totalPoints < level;
  const current = ruler[skill] || 0;
  if (skill === 'q' || skill === 'w' || skill === 'e') {
    if (current >= 5) return { can: false, muted: false, hint: null };
    if (current + 1 === 5) {
      if (!hasPoint) return { can: false, muted: false, hint: null };
      if (level < 9) return { can: false, muted: true, hint: 'Requires ruler level 9' };
    }
    return { can: hasPoint, muted: false, hint: null };
  }
  // r: unlock thresholds at ruler levels 6, 11, 16
  const unlockLevels = [6, 11, 16];
  if (current >= unlockLevels.length) return { can: false, muted: false, hint: null };
  if (!hasPoint) return { can: false, muted: false, hint: null };
  if (level < unlockLevels[current]) return { can: false, muted: true, hint: `Requires ruler level ${unlockLevels[current]}` };
  return { can: true, muted: false, hint: null };
}

function _rulerCanSkillUp(ruler, skill) {
  return rulerSkillUpState(ruler, skill).can;
}

function renderRulerTile(ruler, rulersCatalog, empireEffects) {
  const rulerUnlocked = (empireEffects?.ruler_unlock ?? 0) > 0;
  if (!rulerUnlocked && (!ruler || !ruler.type)) return '';
  if (!ruler || !ruler.type) {
    return `
    <div class="panel ruler-panel-choose" style="cursor:pointer;">
      <div class="panel-header">👑 Ruler</div>
      <div style="color:#aaa;font-size:0.9em;line-height:1.6;padding:6px 0">
        <p style="margin:0 0 8px">Your empire has unlocked the ruler system.</p>
        <p style="margin:0 0 12px">Rulers are powerful heroes that can lead your armies into battle, granting unique combat bonuses scaled with their level.</p>
        <button id="choose-ruler-btn" style="background:#ffa726;color:#111;border:none;border-radius:4px;padding:6px 18px;font-weight:700;cursor:pointer;font-size:0.95em">Select a ruler</button>
      </div>
    </div>`;
  }
  try {
    const def = rulersCatalog?.[ruler.type];
    const rulerDisplayName = def?.name || ruler.name || ruler.type;
    const totalPoints = (ruler.q || 0) + (ruler.w || 0) + (ruler.e || 0) + (ruler.r || 0);
    const hasUnspentPoints = totalPoints < (ruler.level || 1);
    const levelUpBadge = hasUnspentPoints
      ? `<span class="badge" style="background:rgba(255,167,38,0.18);color:#ffa726;border:1px solid rgba(255,167,38,0.45);border-radius:10px;font-size:0.72em;padding:1px 7px;margin-left:6px;font-weight:700;">level up</span>`
      : '';

    const xpStart = ruler.level_xp_start || 0;
    const stepCost = ruler.next_level_xp || 1;
    const xpTarget = xpStart + stepCost;
    const xpInLevel = ruler.xp - xpStart;
    const pct = Math.min(100, (xpInLevel / stepCost) * 100).toFixed(1);
    const atMax = ruler.level >= 18;

    const skills = [
      { key: 'q', label: 'Q' },
      { key: 'w', label: 'W' },
      { key: 'e', label: 'E' },
      { key: 'r', label: 'R' },
    ];
    const skillRows = skills.map(({ key, label }) => {
      const level = ruler[key] || 0;
      const skillDef = def?.skills?.[key];
      const name = skillDef?.name || label;
      const maxLvl = key === 'r' ? 3 : 5;
      const dots = Array.from({length: maxLvl}, (_, i) =>
        `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;border:1.5px solid #66bb6a;background:${i < level ? '#66bb6a' : 'transparent'}"></span>`
      ).join('');
      return `<div style="display:flex;justify-content:space-between;align-items:center;padding:3px 0;">
        <span style="font-size:0.85em;color:#ccc;">${name}</span>
        <div style="display:flex;gap:3px;">${dots}</div>
      </div>`;
    }).join('');

    return `
      <div class="panel ruler-panel-clickable" style="cursor:pointer;">
        <div class="panel-header">👑 Ruler</div>
        <div class="panel-row">
          <span class="label" style="font-weight:700;font-size:1.05em">${rulerDisplayName}${levelUpBadge}</span>
          <span class="value" style="color:#aaa">Lv ${ruler.level}</span>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:0.82em;color:#888;padding:2px 0 3px">
          <span>${Math.floor(ruler.xp)} XP</span>
          <span>${atMax ? 'max level' : `${Math.ceil(xpTarget)} XP`}</span>
        </div>
        <div class="atk-progress-wrap">
          <div class="atk-progress-bar" style="width:${pct}%;background:#66bb6a"></div>
        </div>
        <div style="margin-top:6px;">${skillRows}</div>
      </div>`;
  } catch (err) {
    return `<div class="panel"><div class="panel-header">👑 Ruler</div><div style="color:#e57373;font-size:0.85em">Render error: ${err.message}</div></div>`;
  }
}

export function renderRulerPanel(ruler, rulersCatalog, rulerEffects, empireEffects) {
  const rulerUnlocked = (empireEffects?.ruler_unlock ?? 0) > 0;
  if (!rulerUnlocked && (!ruler || !ruler.type)) return '';
  if (!ruler || !ruler.type) {
    return `
    <div class="panel">
      <div class="panel-header">👑 Ruler</div>
      <div style="color:#aaa;font-size:0.9em;line-height:1.6;padding:6px 0">
        <p style="margin:0 0 8px">Your empire has unlocked the ruler system.</p>
        <p style="margin:0 0 8px">Rulers are powerful heroes that can lead your armies into battle, granting unique combat bonuses scaled with their level.</p>
        <p style="margin:0 0 12px;color:#666;font-size:0.88em">Select a ruler to get started.</p>
        <button id="choose-ruler-btn" style="background:#ffa726;color:#111;border:none;border-radius:4px;padding:6px 18px;font-weight:700;cursor:pointer;font-size:0.95em">Choose Ruler</button>
      </div>
    </div>`;
  }
  try {
  const def = rulersCatalog?.[ruler.type];
  const rulerDisplayName = def?.name || ruler.name || ruler.type;
  const skills = [
    { key: 'q', label: 'Q' },
    { key: 'w', label: 'W' },
    { key: 'e', label: 'E' },
    { key: 'r', label: 'R' },
  ];
  const skillCards = skills
    .map(({ key, label }) => {
      const level = ruler[key] || 0;
      const skillDef = def?.skills?.[key];
      const name = skillDef?.name || label;
      const upState = rulerSkillUpState(ruler, key);
      const upBtn = (upState.can || upState.muted)
        ? `<button class="ruler-skill-up-btn" data-skill="${key}" style="padding:2px 10px;font-size:0.82em;border-radius:3px;font-weight:700;border:none;${upState.can ? 'cursor:pointer;background:#ffa726;color:#111' : 'cursor:default;background:#444;color:#666'}" ${upState.can ? '' : 'disabled'} title="${upState.hint || 'Spend skill point'}">${upState.muted ? '🔒' : '+'}</button>`
        : '';
      const currentEffects = level > 0 ? (skillDef?.levels?.[level - 1] || {}) : {};
      const nextLevelEffects = skillDef?.levels?.[level] || null;

      const _LUMP_SUM_KEYS = new Set(['gold_lump_sum_on_skill_up', 'culture_lump_sum_on_skill_up']);
      const effectLines = Object.entries(skillDef?.levels?.[0] || {}).map(([k]) => {
        try {
          const isLumpSum = _LUMP_SUM_KEYS.has(k);
          // Lump-sums: read current value from YAML level def (not empire.effects — they're one-shot)
          const curVal = level > 0
            ? (isLumpSum ? currentEffects[k] : currentEffects[k])
            : null;
          const nxtVal = nextLevelEffects?.[k];
          const desc = formatEffect(k, curVal ?? (nxtVal ?? 0)).replace(/ \(.*\)$/, '');
          const curStr = isLumpSum && level > 0
            ? `<span style="color:#81c784">${fmtEffectValue(k, curVal)} ✓</span>`
            : curVal != null
              ? `<span style="color:#81c784">${fmtEffectValue(k, curVal)}</span>`
              : `<span style="color:#555">not learned</span>`;
          const nxtStr = nxtVal != null && nextLevelEffects
            ? `<span style="color:#555;font-size:0.82em"> (next: ${fmtEffectValue(k, nxtVal)})</span>`
            : '';
          return `<div style="font-size:0.82em;color:#ccc;margin-top:2px">${desc}: ${curStr}${nxtStr}</div>`;
        } catch (_) { return ''; }
      }).join('');

      const maxLvl = key === 'r' ? 3 : 5;
      const dots = Array.from({length: maxLvl}, (_, i) =>
        `<span style="display:inline-block;width:9px;height:9px;border-radius:50%;border:1.5px solid #66bb6a;background:${i < level ? '#66bb6a' : 'transparent'}"></span>`
      ).join('');

      return `<div style="background:var(--panel-bg,#1e1e1e);border:1px solid var(--border-color,#333);border-radius:6px;padding:8px 10px;margin-top:6px">
        <div style="font-weight:600;font-size:0.9em;color:#ddd;margin-bottom:2px">${name}</div>
        ${effectLines}
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px">
          <div style="display:flex;gap:4px">${dots}</div>
          <div style="display:flex;align-items:center;gap:6px">
            ${upState.muted && upState.hint ? `<span style="font-size:0.75em;color:#555">${upState.hint}</span>` : ''}
            ${upBtn}
          </div>
        </div>
      </div>`;
    })
    .join('');

  return `
    <div class="panel">
      <div class="panel-header">👑 Ruler</div>
      ${(() => {
        const xpStart = ruler.level_xp_start || 0;
        const stepCost = ruler.next_level_xp || 1;
        const xpTarget = xpStart + stepCost;
        const xpInLevel = ruler.xp - xpStart;
        const pct = Math.min(100, (xpInLevel / stepCost) * 100).toFixed(1);
        const atMax = ruler.level >= 18;
        return `<div class="panel-row">
          <span class="label" style="font-weight:700;font-size:1.05em">${rulerDisplayName}</span>
          <span class="value" style="color:#aaa">Lv ${ruler.level}</span>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:0.82em;color:#888;padding:2px 0 3px">
          <span>${Math.floor(ruler.xp)} XP</span>
          <span>${atMax ? 'max level' : `${Math.ceil(xpTarget)} XP`}</span>
        </div>
        <div class="atk-progress-wrap">
          <div class="atk-progress-bar" style="width:${pct}%;background:#66bb6a"></div>
        </div>`;
      })()}
      ${skillCards || '<div style="color:#666;font-size:0.85em;padding:2px 0">No skills assigned</div>'}
    </div>`;
  } catch (err) {
    console.error('renderRulerPanel error:', err);
    return `<div class="panel"><div class="panel-header">Ruler</div><div style="color:#e57373;font-size:0.85em">Render error: ${err.message}</div></div>`;
  }
}

function renderCitizens(citizens) {
  if (!citizens) return '<div class="panel-row"><span class="value">—</span></div>';
  const m = citizens.merchant || 0;
  const s = citizens.scientist || 0;
  const a = citizens.artist || 0;
  const total = m + s + a;
  if (total === 0)
    return '<div class="panel-row"><span class="value" style="color:#666;">No citizens yet</span></div>';
  const p1 = total > 0 ? ((m / total) * 100).toFixed(2) : 33.33;
  const p2 = total > 0 ? (((m + s) / total) * 100).toFixed(2) : 66.66;
  const hint =
    total >= 1 && total <= 5
      ? `<div class="csl-hint">Drag the handles to assign citizens to tasks</div>`
      : '';
  return `${hint}
    <div class="csl-wrap" data-merchant="${m}" data-scientist="${s}" data-artist="${a}" data-total="${total}">
      <div class="csl-track">
        <div class="csl-seg csl-merchant" style="left:0;width:${p1}%"></div>
        <div class="csl-seg csl-scientist" style="left:${p1}%;width:${(p2 - p1).toFixed(2)}%"></div>
        <div class="csl-seg csl-artist" style="left:${p2}%;width:${(100 - p2).toFixed(2)}%"></div>
        <div class="csl-handle" id="csl-h1" style="left:${p1}%;background:#ffa726">🔭</div>
        <div class="csl-handle" id="csl-h2" style="left:${p2}%;background:#81c784">🎨</div>
      </div>
      <div class="csl-labels">
        <div class="csl-lbl"><span>🫂 Merchant</span><strong id="csl-lbl-m">${m}</strong></div>
        <div class="csl-lbl"><span>🔭 Scientist</span><strong id="csl-lbl-s">${s}</strong></div>
        <div class="csl-lbl"><span>🎨 Artist</span><strong id="csl-lbl-a">${a}</strong></div>
      </div>
    </div>
  `;
}

function _initCitizenSlider(el, data) {
  const wrap = el.querySelector('.csl-wrap');
  if (!wrap) return;

  const total = parseInt(wrap.dataset.total, 10);
  if (total < 1) return;

  const track = wrap.querySelector('.csl-track');
  const h1 = wrap.querySelector('#csl-h1');
  const h2 = wrap.querySelector('#csl-h2');
  const segM = wrap.querySelector('.csl-merchant');
  const segS = wrap.querySelector('.csl-scientist');
  const segA = wrap.querySelector('.csl-artist');
  const lblM = wrap.querySelector('#csl-lbl-m');
  const lblS = wrap.querySelector('#csl-lbl-s');
  const lblA = wrap.querySelector('#csl-lbl-a');

  // Current state (integer steps out of total)
  let steps1 = parseInt(wrap.dataset.merchant, 10); // left handle = merchant count
  let steps2 = steps1 + parseInt(wrap.dataset.scientist, 10); // right handle = merchant+scientist

  function pct(steps) {
    return ((steps / total) * 100).toFixed(2) + '%';
  }

  function updateDOM() {
    const p1 = (steps1 / total) * 100;
    const p2 = (steps2 / total) * 100;
    h1.style.left = p1.toFixed(2) + '%';
    h2.style.left = p2.toFixed(2) + '%';
    segM.style.width = p1.toFixed(2) + '%';
    segS.style.left = p1.toFixed(2) + '%';
    segS.style.width = (p2 - p1).toFixed(2) + '%';
    segA.style.left = p2.toFixed(2) + '%';
    segA.style.width = (100 - p2).toFixed(2) + '%';
    lblM.textContent = steps1;
    lblS.textContent = steps2 - steps1;
    lblA.textContent = total - steps2;
    // When handles overlap, raise the contextually correct one:
    // at far left (all artists) h2 should be on top so user can drag right
    // at far right (all merchants) h1 should be on top so user can drag left
    // in the middle with overlap, h1 on top (left drag is more natural)
    if (steps1 === steps2) {
      h1.style.zIndex = steps1 >= total ? '3' : '3';
      h2.style.zIndex = steps2 <= 0 ? '4' : '2';
    } else {
      h1.style.zIndex = '2';
      h2.style.zIndex = '2';
    }
  }

  let _sendTimer = null;
  function scheduleApiCall() {
    clearTimeout(_sendTimer);
    _sendTimer = setTimeout(async () => {
      const dist = { merchant: steps1, scientist: steps2 - steps1, artist: total - steps2 };
      try {
        const resp = await rest.changeCitizen(dist);
        if (resp.success) refresh();
        else if (resp.error) console.error('[citizen-slider]', resp.error);
      } catch (e) {
        console.error('[citizen-slider]', e);
      }
    }, 300);
  }

  function dragHandle(handle, isH1, e) {
    e.preventDefault();
    const rect = track.getBoundingClientRect();
    const startX = e.touches ? e.touches[0].clientX : e.clientX;

    // When both handles are at the same position we can't know ahead of time
    // which one to move. Defer the decision to the first pixel of movement:
    //   drag left  → move h1 (shrink merchants / grow artists)
    //   drag right → move h2 (shrink artists  / grow merchants)
    const overlapping = steps1 === steps2;
    let resolved = overlapping ? null : isH1; // null = not yet decided

    function onMove(ev) {
      const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;

      // Resolve direction on first move while handles overlap
      if (resolved === null) {
        const dx = clientX - startX;
        if (dx === 0) return; // no movement yet
        resolved = dx < 0; // true = isH1, false = isH2
      }

      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const raw = Math.round(frac * total);
      if (resolved) {
        steps1 = Math.max(0, Math.min(steps2, raw));
      } else {
        steps2 = Math.max(steps1, Math.min(total, raw));
      }
      updateDOM();
      scheduleApiCall();
    }

    function onUp() {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onUp);
    }

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onUp);
  }

  h1.addEventListener('mousedown', (e) => dragHandle(h1, true, e));
  h1.addEventListener('touchstart', (e) => dragHandle(h1, true, e), { passive: false });
  h2.addEventListener('mousedown', (e) => dragHandle(h2, false, e));
  h2.addEventListener('touchstart', (e) => dragHandle(h2, false, e), { passive: false });

  // Set initial z-indices in case handles already overlap on first render
  updateDOM();
}

function renderProduction(label, items) {
  if (!items || typeof items !== 'object' || Object.keys(items).length === 0) {
    return `<div class="panel-row"><span class="label">${label}</span><span class="value">idle</span></div>`;
  }
  // Show only the first (current) item
  const entries = Object.entries(items);
  if (entries.length === 0) {
    return `<div class="panel-row"><span class="label">${label}</span><span class="value">idle</span></div>`;
  }
  const [iid, remaining] = entries[0];
  return `<div class="panel-row"><span class="label">${iid}</span><span class="value">${fmt(remaining)} left</span></div>`;
}

// Colour constants for source labels
const _SRC_COLOR_ARTIFACT = '#FFD700';   // gold
const _SRC_COLOR_RULER    = '#FFD700';   // gold
const _SRC_COLOR_RALLY    = '#87CEEB';   // light blue
const _SRC_COLOR_ERA      = '#87CEEB';   // light blue
const _SRC_COLOR_TROPHY   = '#cd7f32';   // bronze
const _SRC_COLOR_ALLIANCE = '#4fc3f7';   // accent blue

function _resolveName(iid, items) {
  return items?.buildings?.[iid]?.name
    || items?.knowledge?.[iid]?.name
    || items?.catalog?.[iid]?.name
    || iid;
}

// Render source breakdown rows for an offset effect key (additive).
// fmtVal(v) formats a single numeric value (e.g. "+1.23" or "+1.23k").
// items: st.items for name resolution (optional).
function _renderOffsetSourceRows(effectSources, key, fmtVal, rulerName, items) {
  const src = effectSources?.[key] || {};
  let html = '';
  for (const [iid, v] of Object.entries(src.buildings || {}))
    if (v > 0.0005) html += `<div class="panel-row"><span class="label">${fmtVal(v)}</span><span class="value">${_resolveName(iid, items)}</span></div>`;
  for (const [iid, v] of Object.entries(src.knowledge || {}))
    if (v > 0.0005) html += `<div class="panel-row"><span class="label">${fmtVal(v)}</span><span class="value">${_resolveName(iid, items)}</span></div>`;
  for (const [iid, v] of Object.entries(src.artifacts || {}))
    if (v > 0.0005) html += `<div class="panel-row"><span class="label">${fmtVal(v)}</span><span class="value" style="color:${_SRC_COLOR_ARTIFACT}">⚜ ${_resolveName(iid, items)}</span></div>`;
  for (const [iid, v] of Object.entries(src.trophies || {}))
    if (v > 0.0005) html += `<div class="panel-row"><span class="label">${fmtVal(v)}</span><span class="value" style="color:${_SRC_COLOR_TROPHY}">🏆 ${_resolveName(iid, items)}</span></div>`;
  if (src.ruler > 0.0005 && rulerName)
    html += `<div class="panel-row"><span class="label">${fmtVal(src.ruler)}</span><span class="value" style="color:${_SRC_COLOR_RULER}">👑 ${rulerName}</span></div>`;
  if (src.alliance > 0.0005)
    html += `<div class="panel-row"><span class="label">${fmtVal(src.alliance)}</span><span class="value" style="color:${_SRC_COLOR_ALLIANCE}">🤝 Alliance</span></div>`;
  if (src.end_rally > 0.0005)
    html += `<div class="panel-row"><span class="label">${fmtVal(src.end_rally)}</span><span class="value" style="color:${_SRC_COLOR_RALLY}">⚔ End Rally</span></div>`;
  if (src.era > 0.0005)
    html += `<div class="panel-row"><span class="label">${fmtVal(src.era)}</span><span class="value" style="color:${_SRC_COLOR_ERA}">Era</span></div>`;
  return html;
}

// Render source breakdown rows for a modifier effect key (percentage).
// skipCategories: source category names already rendered separately (e.g. ['citizens']).
function _renderModifierSourceRows(effectSources, key, rulerName, skipCategories = [], items) {
  if (!key) return '';
  const src = effectSources?.[key] || {};
  let html = '';
  for (const [iid, v] of Object.entries(src.buildings || {}))
    if (v > 0.0005) html += `<div class="panel-row"><span class="label">+${(v * 100).toFixed(0)}%</span><span class="value">${_resolveName(iid, items)}</span></div>`;
  for (const [iid, v] of Object.entries(src.knowledge || {}))
    if (v > 0.0005) html += `<div class="panel-row"><span class="label">+${(v * 100).toFixed(0)}%</span><span class="value">${_resolveName(iid, items)}</span></div>`;
  for (const [iid, v] of Object.entries(src.artifacts || {}))
    if (v > 0.0005) html += `<div class="panel-row"><span class="label">+${(v * 100).toFixed(0)}%</span><span class="value" style="color:${_SRC_COLOR_ARTIFACT}">⚜ ${_resolveName(iid, items)}</span></div>`;
  for (const [iid, v] of Object.entries(src.trophies || {}))
    if (v > 0.0005) html += `<div class="panel-row"><span class="label">+${(v * 100).toFixed(0)}%</span><span class="value" style="color:${_SRC_COLOR_TROPHY}">🏆 ${_resolveName(iid, items)}</span></div>`;
  if (src.ruler > 0.0005 && rulerName)
    html += `<div class="panel-row"><span class="label">+${(src.ruler * 100).toFixed(0)}%</span><span class="value" style="color:${_SRC_COLOR_RULER}">👑 ${rulerName}</span></div>`;
  if (src.alliance > 0.0005)
    html += `<div class="panel-row"><span class="label">+${(src.alliance * 100).toFixed(0)}%</span><span class="value" style="color:${_SRC_COLOR_ALLIANCE}">🤝 Alliance</span></div>`;
  if (src.end_rally > 0.0005)
    html += `<div class="panel-row"><span class="label">+${(src.end_rally * 100).toFixed(0)}%</span><span class="value" style="color:${_SRC_COLOR_RALLY}">⚔ End Rally</span></div>`;
  if (src.era > 0.0005)
    html += `<div class="panel-row"><span class="label">+${(src.era * 100).toFixed(0)}%</span><span class="value" style="color:${_SRC_COLOR_ERA}">Era</span></div>`;
  return html;
}

function _fmtSpeedH(perSec) {
  const h = perSec * 3600;
  if (Math.abs(h) >= 1e6) return +(h / 1e6).toPrecision(3) + 'M/h';
  if (Math.abs(h) >= 1e3) return +(h / 1e3).toPrecision(3) + 'k/h';
  return +h.toPrecision(3) + '/h';
}

function renderBuildSpeed(effectSources, effects, baseBuildSpeed, rulerName, siegeArmyCount, baseSiegePerArmy) {
  baseBuildSpeed = baseBuildSpeed ?? 1.0;
  const buildOffset = effects?.build_speed_offset || 0;
  const buildModifier = effects?.build_speed_modifier || 0;
  const effective = calcBuildSpeed({ base_build_speed: baseBuildSpeed, effects });

  const items = st.items;
  let html = `<div class="panel-row"><span class="label">+${_fmtSpeedH(baseBuildSpeed)}</span><span class="value">(base)</span></div>`;
  html += _renderOffsetSourceRows(effectSources, 'build_speed_offset', (v) => `+${_fmtSpeedH(v)}`, rulerName, items);
  html += '<div class="panel-row" style="border-top:1px solid #555;margin:6px 0;padding-top:6px"></div>';
  html += _renderModifierSourceRows(effectSources, 'build_speed_modifier', rulerName, [], items);
  const totalOffset = baseBuildSpeed + buildOffset;
  const multiplier = 1 + buildModifier;
  html += '<div class="panel-row" style="border-top:1px solid #555;margin:6px 0;padding-top:6px"></div>';
  const effectiveStr = siegeArmyCount > 0
    ? `<s style="color:#555">${_fmtSpeedH(effective)}</s>`
    : _fmtSpeedH(effective);
  html += `<div class="panel-row" style="color:#4fc3f7;font-weight:bold"><span class="label">= ${_fmtSpeedH(totalOffset)} × ${multiplier.toFixed(2)}</span><span class="value">${effectiveStr}</span></div>`;

  // ── Siege penalty (shown when under siege) ──
  if (siegeArmyCount > 0) {
    const resilienceModifier = effects?.siege_construction_speed_per_army_modifier || 0;
    const effectivePerArmy = Math.max(0, (baseSiegePerArmy ?? 0.05) - resilienceModifier);
    const maxCap = effects?.max_siege_construction_speed_modifier || 0;
    const rawPenalty = siegeArmyCount * effectivePerArmy;
    const isCapped = maxCap > 0 && rawPenalty > maxCap;
    const penalty = isCapped ? maxCap : rawPenalty;
    const penaltySpeed = effective * (1 - penalty);
    const armyLabel = `${siegeArmyCount} arm${siegeArmyCount > 1 ? 'ies' : 'y'}`;
    html += `<div class="panel-row" style="border-top:1px solid #c62828;margin:6px 0 0;padding-top:6px">`;
    html += `<span class="label" style="color:#ef5350;font-weight:bold">⚔ Siege (${armyLabel})</span>`;
    html += `<span class="value" style="color:#ef5350"></span></div>`;
    // per-army penalty row
    const resLabel = resilienceModifier > 0
      ? ` − ${(resilienceModifier * 100).toFixed(0)}% resilience`
      : '';
    html += `<div class="panel-row"><span class="label" style="color:#ef9a9a">−${(effectivePerArmy * 100).toFixed(0)}%/army</span><span class="value" style="color:#888;font-size:10px">(base${resLabel})</span></div>`;
    // total raw penalty
    if (isCapped) {
      html += `<div class="panel-row"><span class="label" style="color:#ef9a9a">−${(rawPenalty * 100).toFixed(0)}% raw</span><span class="value" style="color:#888;font-size:10px">${siegeArmyCount} × ${(effectivePerArmy * 100).toFixed(0)}%</span></div>`;
      html += `<div class="panel-row"><span class="label" style="color:#ef5350">−${(maxCap * 100).toFixed(0)}% (capped)</span><span class="value" style="color:#888;font-size:10px">max cap</span></div>`;
    } else {
      html += `<div class="panel-row"><span class="label" style="color:#ef5350">−${(penalty * 100).toFixed(0)}%</span><span class="value" style="color:#888;font-size:10px">${siegeArmyCount} × ${(effectivePerArmy * 100).toFixed(0)}%</span></div>`;
    }
    html += `<div class="panel-row" style="border-top:1px solid #c62828;margin:4px 0 0;padding-top:4px"><span class="label" style="color:#ef5350;font-weight:bold">= ${_fmtSpeedH(penaltySpeed)}</span><span class="value" style="color:#ef5350;font-weight:bold">effective</span></div>`;
  }

  return html;
}

function renderResearchSpeed(effectSources, effects, citizens, citizenEffect, baseResearchSpeed, rulerName) {
  baseResearchSpeed = baseResearchSpeed ?? 1.0;
  const researchOffset = effects?.research_speed_offset || 0;
  const researchModifier = effects?.research_speed_modifier || 0;
  const scientistCount = citizens?.scientist || 0;
  const scientistCitizenBonus = 1 + (effects?.scientist_citizen_bonus || 0);
  const scientistBonus = scientistCount * citizenEffect * scientistCitizenBonus;
  const totalOffset = baseResearchSpeed + researchOffset;
  const multiplier = 1 + researchModifier + scientistBonus;
  const effective = calcResearchSpeed({ base_research_speed: baseResearchSpeed, effects, citizens, citizen_effect: citizenEffect });

  const items = st.items;
  let html = `<div class="panel-row"><span class="label">+${_fmtSpeedH(baseResearchSpeed)}</span><span class="value">(base)</span></div>`;
  html += _renderOffsetSourceRows(effectSources, 'research_speed_offset', (v) => `+${_fmtSpeedH(v)}`, rulerName, items);
  html += '<div class="panel-row" style="border-top:1px solid #555;margin:6px 0;padding-top:6px"></div>';
  const bonusLabel = scientistCitizenBonus > 1
    ? `(${scientistCount} 🔭 × ${citizenEffect} × <span style="color:#ffd54f">👑${scientistCitizenBonus.toFixed(1)}</span>)`
    : `(${scientistCount} 🔭 × ${citizenEffect})`;
  html += `<div class="panel-row"><span class="label">+${(scientistBonus * 100).toFixed(0)}%</span><span class="value">${bonusLabel}</span></div>`;
  html += _renderModifierSourceRows(effectSources, 'research_speed_modifier', rulerName, ['citizens'], items);
  html += '<div class="panel-row" style="border-top:1px solid #555;margin:6px 0;padding-top:6px"></div>';
  html += `<div class="panel-row" style="color:#ffa726;font-weight:bold"><span class="label">= ${_fmtSpeedH(totalOffset)} × ${multiplier.toFixed(2)}</span><span class="value">${_fmtSpeedH(effective)}</span></div>`;
  return html;
}

function renderRestoreLife(effectSources, effects, baseRestore, rulerName) {
  const key = 'restore_life_after_loss_offset';
  const sources = effectSources[key] || {};
  const hasAnySources = Object.values(sources).some((v) => {
    if (typeof v === 'object') return Object.values(v).some((x) => x > 0.05);
    return v > 0.05;
  });
  if (!hasAnySources && !(effects?.[key] > 0.05)) return '';

  const html = _renderOffsetSourceRows(effectSources, key, (v) => `+${Math.round(v)}`, rulerName, st.items);
  const totalBonus = Math.round(effects?.[key] || 0);
  const base = Math.round(baseRestore ?? 1);
  return html + '<div class="panel-row" style="border-top:1px solid #555;margin:6px 0;padding-top:6px"></div>'
    + `<div class="panel-row" style="color:#ef9a9a;font-weight:bold"><span class="label">= ${base + totalBonus} (${base} +${totalBonus})</span></div>`;
}

function fmtPerH(perSecond) {
  const h = perSecond * 3600;
  if (Math.abs(h) >= 1e6) return +(h / 1e6).toPrecision(3) + 'M/h';
  if (Math.abs(h) >= 1e3) return +(h / 1e3).toPrecision(3) + 'k/h';
  return +h.toPrecision(3) + '/h';
}

// effects[key] from the backend is already the full aggregated sum of all
// building + knowledge contributions (see empire_service.recalculate_effects).
// Do NOT iterate completedBuildings here — that would double-count.
function calcIncome(resourceType, effects, citizens, citizenEffect, baseAmount, currentGold, buildingGoldMod) {
  baseAmount = baseAmount ?? 0;
  if (resourceType === 'life') {
    return baseAmount + (effects?.life_regen_modifier || 0);
  }
  const effCe = citizenEffect || 0; // backend already sends effective_citizen_effect (includes citizen_effect_modifier)
  if (resourceType === 'gold') {
    const offset = baseAmount + (effects?.gold_offset || 0);
    const modifier =
      (citizens?.merchant || 0) * effCe
      + ((citizens?.artist || 0) + (citizens?.scientist || 0)) * (effects?.other_citizen_gold_modifier || 0)
      + (effects?.gold_modifier || 0)
      + (buildingGoldMod || 0); // backend-computed: completed buildings × gold_modifier_per_building
    // gold_interest is a %/hour rate — divide by 3600 to get the per-second contribution.
    const interest = (effects?.gold_interest || 0) * (currentGold || 0) / 3600;
    return offset * (1 + modifier) + interest;
  }
  // culture
  const offset = baseAmount + (effects?.culture_offset || 0);
  const modifier =
    (citizens?.artist || 0) * effCe + (effects?.culture_modifier || 0);
  return offset * (1 + modifier);
}

function renderResourceIncome(resourceType, effectSources, effects, citizens, citizenEffect, baseAmount, rulerName, rallyActive, currentGold, buildingGoldMod, buildingCount) {
  let effectOffsetKey, effectModifierKey, citizenType, citizenCount;
  if (resourceType === 'gold') {
    citizenType = 'merchant'; effectOffsetKey = 'gold_offset'; effectModifierKey = 'gold_modifier';
    citizenCount = citizens?.merchant || 0;
  } else if (resourceType === 'culture') {
    citizenType = 'artist'; effectOffsetKey = 'culture_offset'; effectModifierKey = 'culture_modifier';
    citizenCount = citizens?.artist || 0;
  } else {
    citizenType = null; effectOffsetKey = 'life_regen_modifier'; effectModifierKey = null; citizenCount = 0;
  }

  baseAmount = baseAmount ?? 0;
  const fmtH = (v) => {
    const h = v * 3600;
    if (Math.abs(h) >= 1e6) return +(h / 1e6).toPrecision(3) + 'M/h';
    if (Math.abs(h) >= 1e3) return +(h / 1e3).toPrecision(3) + 'k/h';
    return +h.toPrecision(3) + '/h';
  };

  let html = '';
  if (baseAmount > 0)
    html += `<div class="panel-row"><span class="label">+${fmtH(baseAmount)}</span><span class="value">(base)</span></div>`;

  html += _renderOffsetSourceRows(effectSources, effectOffsetKey, (v) => `+${fmtH(v)}`, rulerName, st.items);

  const totalOffset = baseAmount + (effects[effectOffsetKey] || 0);

  if (resourceType === 'life') {
    html += '<div class="panel-row" style="border-top:1px solid #555;margin:6px 0;padding-top:6px"></div>';
    html += `<div class="panel-row" style="color:#90ee90;font-weight:bold"><span class="label">= ${fmtH(totalOffset)}/h</span></div>`;
    return html;
  }

  html += '<div class="panel-row" style="border-top:1px solid #555;margin:6px 0;padding-top:6px"></div>';
  const effCe = citizenEffect || 0; // backend already sends effective_citizen_effect (includes citizen_effect_modifier)
  const citizenBonus = citizenCount * effCe;
  const citizenIcon = resourceType === 'gold' ? '🫂' : '🎨';
  html += `<div class="panel-row"><span class="label">+${(citizenBonus * 100).toFixed(0)}%</span><span class="value">(${citizenCount} ${citizenIcon} × ${effCe.toFixed ? Number(effCe.toFixed(4)) : effCe})</span></div>`;
  if ((effects?.citizen_effect_modifier || 0) > 0)
    html += `<div class="panel-row"><span class="label" style="color:#aaa">+${(effects.citizen_effect_modifier * 100).toFixed(0)}% efficiency</span><span class="value" style="color:#888">citizen bonus</span></div>`;
  const otherMod = effects?.other_citizen_gold_modifier || 0;
  if (resourceType === 'gold' && otherMod > 0) {
    const otherCount = (citizens?.artist || 0) + (citizens?.scientist || 0);
    html += `<div class="panel-row"><span class="label">+${(otherCount * otherMod * 100).toFixed(0)}%</span><span class="value">(${otherCount} 🎨/🔬 × ${(otherMod * 100).toFixed(1)}%)</span></div>`;
  }
  const perBuildingMod = effects?.gold_modifier_per_building || 0;
  const buildingGoldBonus = resourceType === 'gold' ? (buildingGoldMod || 0) : 0;
  if (resourceType === 'gold' && perBuildingMod > 0)
    html += `<div class="panel-row"><span class="label">+${(buildingGoldBonus * 100).toFixed(0)}%</span><span class="value">(${buildingCount || 0} 🏗 × ${(perBuildingMod * 100).toFixed(1)}%)</span></div>`;
  html += _renderModifierSourceRows(effectSources, effectModifierKey, rulerName, ['citizens'], st.items);

  const otherGoldBonus = resourceType === 'gold'
    ? ((citizens?.artist || 0) + (citizens?.scientist || 0)) * otherMod
    : 0;
  const totalModifier = citizenBonus + otherGoldBonus + buildingGoldBonus + (effects[effectModifierKey] || 0);
  const multiplier = 1 + totalModifier;
  const flowTotal = totalOffset * multiplier;
  const color = resourceType === 'gold' ? '#4fc3f7' : '#ffa726';
  html += '<div class="panel-row" style="border-top:1px solid #555;margin:6px 0;padding-top:6px"></div>';
  html += `<div class="panel-row" style="color:${color};font-weight:bold"><span class="label">= ${fmtH(totalOffset)} × ${multiplier.toFixed(2)}</span><span class="value">${fmtH(flowTotal)}/h</span></div>`;

  const interestRate = resourceType === 'gold' ? (effects?.gold_interest || 0) : 0;
  if (interestRate > 0) {
    html += '<div class="panel-row" style="border-top:1px solid #555;margin:6px 0;padding-top:6px"></div>';
    html += `<div style="font-size:0.82em;color:#9999a8;margin-bottom:4px;text-transform:uppercase;letter-spacing:.05em">Interest</div>`;
    html += _renderModifierSourceRows(effectSources, 'gold_interest', rulerName, [], st.items);
    // interestRate is %/hour; fmtH() expects a per-second value (it multiplies by 3600 for display).
    const interestGain = (interestRate * (currentGold || 0)) / 3600;
    html += `<div class="panel-row"><span class="label">${(interestRate * 100).toFixed(1)}% of ${Math.round(currentGold || 0).toLocaleString('de-DE')} 💰</span><span class="value">+${fmtH(interestGain)}</span></div>`;
    const total = flowTotal + interestGain;
    html += '<div class="panel-row" style="border-top:1px solid #555;margin:6px 0;padding-top:6px"></div>';
    html += `<div class="panel-row" style="color:${color};font-weight:bold"><span class="label">= ${fmtH(flowTotal)} + ${fmtH(interestGain)}</span><span class="value">${fmtH(total)}/h</span></div>`;
    return html;
  }
  return html;
}

// ── Attacks status bar ───────────────────────────────────

function _resolveEmpireName(uid) {
  if (uid === 0 || uid === '0') return 'AI';
  if (_empiresData) {
    const e = _empiresData.find((x) => x.uid === uid);
    if (e) return e.name;
  }
  return `#${uid}`;
}

function _resolveEmpireUsername(uid) {
  if (_empiresData) {
    const e = _empiresData.find((x) => x.uid === uid);
    if (e) return e.username || '';
  }
  return '';
}

function _resolveEmpireBotProbability(uid) {
  if (_empiresData) {
    const e = _empiresData.find((x) => x.uid === uid);
    if (e) return e.bot_probability ?? 0.5;
  }
  return 0.5;
}

function _fmtSecs(s) {
  if (s == null || s < 0) return '—';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  if (h > 0) return `${h}:${mm}:${ss}`;
  return `${mm}:${ss}`;
}

const PHASE_LABEL = {
  traveling: { text: 'traveling', cls: 'phase-traveling' },
  in_siege: { text: 'siege', cls: 'phase-siege' },
  in_battle: { text: 'battle', cls: 'phase-battle' },
};

function _attackEntry(a, direction) {
  const pInfo = PHASE_LABEL[a.phase] || { text: a.phase, cls: '' };
  const otherUid = direction === 'in' ? a.attacker_uid : a.defender_uid;
  const empireName = _resolveEmpireName(otherUid);
  const isAI = otherUid === 0 || otherUid === '0';
  const username = isAI
    ? ''
    : direction === 'in'
      ? a.attacker_username || _resolveEmpireUsername(otherUid)
      : _resolveEmpireUsername(otherUid);
  const isBot = !isAI && (_resolveEmpireBotProbability(otherUid) ?? 0.5) >= 0.70;
  const usernameLabel = username ? `${username}${isBot ? ' 🤖' : ''}` : (isBot ? '🤖' : '');
  const empLabel = isAI ? 'AI' : usernameLabel ? `${empireName} (${usernameLabel})` : empireName;
  const armyName = a.army_name || '';
  const displayedArmyName =
    armyName && a.is_spy && direction === 'out' ? `"${armyName}"` : armyName;
  // Show army name as primary label; empire/username as secondary hint
  const empName = displayedArmyName
    ? `${displayedArmyName}<span class="atk-empire-hint"> · ${escHtml(empLabel)}</span>`
    : escHtml(empLabel);

  const showWatch = direction === 'out' && (a.phase === 'in_siege' || a.phase === 'in_battle');

  // For outgoing attacks in siege/battle: the whole entry is clickable (spectate)
  const outClickable = showWatch;
  const outDataAttrs = outClickable
    ? `data-attack-id="${a.attack_id}" data-defender-uid="${a.defender_uid}" title="Watch battle" style="cursor:pointer"`
    : '';

  let countdown = '';
  let pct = 0;
  if (a.phase === 'traveling') {
    countdown = `<span class="atk-cd" data-atk-cd="${a.attack_id}" data-remain="${a.eta_seconds.toFixed(2)}" data-total="${a.total_eta_seconds.toFixed(2)}">${_fmtSecs(a.eta_seconds)}</span>`;
    pct = a.total_eta_seconds > 0 ? Math.round((1 - a.eta_seconds / a.total_eta_seconds) * 100) : 0;
  } else if (a.phase === 'in_siege') {
    countdown = `<span class="atk-cd" data-atk-cd="${a.attack_id}" data-remain="${a.siege_remaining_seconds.toFixed(2)}" data-total="${a.total_siege_seconds.toFixed(2)}">${_fmtSecs(a.siege_remaining_seconds)}</span>`;
    pct =
      a.total_siege_seconds > 0
        ? Math.round((1 - a.siege_remaining_seconds / a.total_siege_seconds) * 100)
        : 0;
  } else if (a.phase === 'in_battle') {
    const elapsed = a.battle_elapsed_seconds ?? 0;
    countdown = `<span class="atk-cd atk-cd-battle" data-atk-battle-elapsed="${elapsed.toFixed(2)}">⚔ ${_fmtSecs(elapsed)}</span>`;
    pct = 100;
  }
  pct = Math.max(0, Math.min(100, pct));

  // Icon: ⚠ for incoming, 👑 ruler, 🕵 spy, 👁 watchable, → otherwise
  const icon = direction === 'in' ? '⚠' : a.with_ruler ? '👑' : a.is_spy ? '🕵' : showWatch ? '👁' : '→';

  return `
    <div class="attack-entry attack-${direction}${direction === 'in' ? ' attack-in-clickable' : ''}${outClickable ? ' atk-watch-entry' : ''}" ${direction === 'in' ? `data-attack-id="${a.attack_id}" data-attacker-uid="${a.attacker_uid}" title="Click to open battle view" style="cursor:pointer"` : outDataAttrs}>
      <div class="atk-row">
        <span class="atk-icon">${icon}</span>
        <span class="atk-name">${empName}</span>
        <span class="phase-tag ${pInfo.cls}">${pInfo.text}</span>
        ${countdown}
      </div>
      <div class="atk-progress-wrap">
        <div class="atk-progress-bar atk-progress-${a.phase.replace('_', '-')}" data-atk-bar="${a.attack_id}" style="width:${pct}%"></div>
      </div>
    </div>`;
}

function renderAttacksBar(data) {
  const incoming = data.attacks_incoming || [];
  const outgoing = data.attacks_outgoing || [];

  const inRows = incoming.length
    ? sortIncoming(incoming).map((a) => _attackEntry(a, 'in')).join('')
    : '<div class="atk-empty">No active attacks</div>';
  const outRows = outgoing.length
    ? sortIncoming(outgoing).map((a) => _attackEntry(a, 'out')).join('')
    : '<div class="atk-empty">No active attacks</div>';

  const inHeader = `Incoming${incoming.length ? ` <span class="atk-badge atk-badge-in">${incoming.length}</span>` : ''}`;
  const outHeader = `Outgoing${outgoing.length ? ` <span class="atk-badge atk-badge-out">${outgoing.length}</span>` : ''}`;

  return `
    <div class="panel attacks-bar-panel">
      <div class="attacks-bar-grid">
        <div>
          <div class="panel-header">${inHeader}</div>
          ${inRows}
        </div>
        <div>
          <div class="panel-header">${outHeader}</div>
          ${outRows}
        </div>
      </div>
    </div>`;
}

function renderEffects(effects) {
  if (!effects || Object.keys(effects).length === 0) {
    return '<div class="panel-row"><span class="value">—</span></div>';
  }
  return Object.entries(effects)
    .map(
      ([k, v]) =>
        `<div class="panel-row"><span class="label">${formatEffect(k, v)}</span><span class="value"></span></div>`
    )
    .join('');
}

function _allianceGroupBorderStyle(rankIndex) {
  const e = _empiresData?.[rankIndex];
  const gid = e?.alliance_group_id;
  if (gid == null) return '';
  const prevGid = _empiresData?.[rankIndex - 1]?.alliance_group_id;
  const nextGid = _empiresData?.[rankIndex + 1]?.alliance_group_id;
  const isTop = prevGid !== gid;
  const isBottom = nextGid !== gid;
  const c = 'var(--accent,#4fc3f7)';
  let style = `border-left:1px solid ${c};border-right:1px solid ${c};`;
  style += isTop ? `border-top:1px solid ${c};margin-top:3px;` : '';
  style += isBottom ? `border-bottom:1px solid ${c};margin-bottom:3px;` : '';
  return style;
}

function _empireRowHtml(e, i) {
  const dot = (online) =>
    `<span style="display:inline-block;width:7px;height:7px;border-radius:50%;flex-shrink:0;background:${online ? 'var(--success,#66bb6a)' : '#3a3a4a'};${online ? 'box-shadow:0 0 4px var(--success,#66bb6a)' : ''}"></span>`;
  const groupBorderStyle = _allianceGroupBorderStyle(i);
  return `
    <div class="panel-row" style="display:flex;flex-direction:row;align-items:stretch;padding:4px 8px;gap:8px;border-bottom:1px solid var(--border-color,#2a2a3a);${e.is_self ? 'background:rgba(255,255,255,0.06);' : ''}${groupBorderStyle}">
      <div style="display:flex;align-items:center;gap:5px;flex:1;min-width:0;">
        <span style="color:#888;font-size:0.8em;min-width:16px;">${i + 1}</span>
        ${dot(e.online)}
        <div style="min-width:0;">
          <div style="font-weight:${e.is_self ? 'bold' : 'normal'};color:${e.is_self ? 'var(--accent,#4fc3f7)' : 'inherit'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${e.name} <span style="font-size:0.8em;color:#c9a84c;">${_toRoman(e.era || 1)}</span>${e.username ? (() => { const _cm = e.season_place === 1 ? '🥇' : e.season_place === 2 ? '🥈' : e.season_place === 3 ? '🥉' : ''; const _pm = e.past_champion ? '🎖️' : ''; const _icons = (e.is_bot ? ' 🤖' : '') + (_cm ? ' ' + _cm : '') + (_pm ? ' ' + _pm : ''); return ` <span style="color:#888;font-weight:normal;font-size:0.82em;">(${e.username}${_icons ? `<span class="icon-legend-trigger" style="cursor:pointer;">${_icons}</span>` : ''})</span>`; })() : ''}${e.is_self ? ' ★' : ''}</div>
          <div style="color:#ffa726;font-size:0.82em;">${fmtNumber(e.resources?.culture ?? e.culture)} ✦${e.alliance_group_culture != null ? ` <span style="color:var(--accent,#4fc3f7);">(${fmtNumber(e.alliance_group_culture)})</span>` : ''}${(e.artifact_count || 0) > 0 ? `<span class="art-info-trigger" style="margin-left:6px;cursor:pointer;font-size:1.25em;letter-spacing:2px;vertical-align:middle;" title="What are artifacts?">${(() => { const p = e.artifact_protected_count || 0; const u = (e.artifact_count || 0) - p; return '<span style="color:#4fc3f7;text-shadow:0 0 8px #4fc3f7;">⚜</span>'.repeat(p) + '<span style="color:#c9a84c;">⚜</span>'.repeat(u); })()}</span>` : ''}</div>
        </div>
      </div>
      <div style="display:flex;flex-direction:row;align-items:center;gap:4px;">
        ${
          ((st.summary?.effects?.enable_army ?? 0) > 0 && e.can_attack)
            ? `<button class="empire-attack-btn" data-uid="${e.uid}" data-name="${e.name}" style="${EMPIRE_ROW_ACTION_BTN_STYLE}background:var(--danger,#e53935);border:1px solid var(--danger,#e53935);cursor:pointer;">⚔</button>`
            : ''
        }
        ${
          !e.is_self
            ? `<a href="#empire/${e.uid}" class="empire-detail-btn${e.alliance_status === 'pending_received' ? ' has-alliance-request' : ''}" style="${EMPIRE_ROW_ACTION_BTN_STYLE}background:var(--accent,#4fc3f7);border:1px solid var(--accent,#4fc3f7);" ${e.alliance_status === 'pending_received' ? 'title="Alliance request received"' : ''}>🏰</a>`
            : ''
        }
      </div>
    </div>
  `;
}

async function refreshTrophies() {
  try {
    const resp = await rest.getTrophies();
    _trophiesData = resp?.trophies ?? [];
    const sec = container.querySelector('#trophies-section');
    if (sec) sec.innerHTML = renderTrophiesSection(_trophiesData);
    bindTrophyEvents();
  } catch (err) {
    console.error('[dashboard] getTrophies failed:', err);
  }
}

function renderTrophiesSection(trophies) {
  if (!trophies || trophies.length === 0) return '';
  const tiles = trophies.map((t) => {
    const effectStr = fmtEffectsInline(t.effects || {});
    const lockedClass = t.earned ? '' : ' trophy-tile--locked';
    return `
      <div class="trophy-tile${lockedClass}" data-iid="${t.iid}" title="${t.name}">
        <div class="trophy-tile-img">
          ${t.image ? `<img src="${t.image}" alt="${t.name}" class="trophy-tile-img-src">` : '<span class="trophy-tile-icon">🏆</span>'}
        </div>
        <div class="trophy-tile-title">${t.name}${Object.keys(t.effects || {}).length > 0 ? ' <span style="color:#4fc3f7;font-size:0.8em;">◆</span>' : ''}</div>
      </div>
    `;
  }).join('');

  return `
    <div class="panel">
      <div class="panel-header" style="cursor:pointer;user-select:none" id="trophy-panel-header">
        Trophies <span style="color:#666;font-size:0.8em;font-weight:normal">${trophies.filter(t => t.earned).length}/${trophies.length}</span>
        <span id="trophy-expand-toggle" style="margin-left:auto;font-size:0.75em;color:#555;font-weight:normal">▸ Show all</span>
      </div>
      <div class="trophy-tile-grid trophy-tile-grid--collapsed">${tiles}</div>
    </div>
  `;
}

function bindTrophyEvents() {
  const sec = container.querySelector('#trophies-section');
  if (!sec) return;

  const grid = sec.querySelector('.trophy-tile-grid');

  // Expand / collapse toggle
  const header = sec.querySelector('#trophy-panel-header');
  const toggle = sec.querySelector('#trophy-expand-toggle');
  if (header && grid && toggle) {
    header.addEventListener('click', () => {
      const collapsed = grid.classList.toggle('trophy-tile-grid--collapsed');
      toggle.textContent = collapsed ? '▸ Show all' : '▾ Collapse';
    });
  }

  // Click tile: open overlay
  sec.querySelectorAll('.trophy-tile').forEach((tile) => {
    tile.addEventListener('click', () => _showTrophyOverlay(tile.dataset.iid));
  });

}

function _showTrophyOverlay(iid) {
  const trophies = _trophiesData;
  if (!trophies?.length) return;
  let idx = trophies.findIndex((t) => t.iid === iid);
  if (idx < 0) return;

  document.querySelector('.trophy-detail-overlay')?.remove();

  const overlay = document.createElement('div');
  overlay.className = 'trophy-detail-overlay tt-overlay visible';
  document.body.appendChild(overlay);

  function render() {
    const trophy = trophies[idx];
    const effectRows = Object.entries(trophy.effects || {}).map(([k, v]) =>
      `<div class="tt-dp-row tt-dp-effects">${fmtEffectRow(k, v)}</div>`
    ).join('');
    const earnedLine = trophy.earned && trophy.earned_at
      ? `<div style="color:#66bb6a;font-size:0.85em;margin-bottom:8px">✓ Earned ${new Date(trophy.earned_at * 1000).toLocaleDateString()}</div>`
      : `<div style="color:#888;font-size:0.85em;margin-bottom:8px">Locked</div>`;
    const conditionLabel = fmtTrophyCondition(trophy.condition);
    const progressText = trophy.earned
      ? '✅'
      : fmtTrophyProgress(trophy.progress_current, trophy.progress_target);
    const progressBar = (!trophy.earned && trophy.progress_target)
      ? `<div class="trophy-progress-bar"><div class="trophy-progress-bar-fill" style="width:${Math.min(100, 100 * (trophy.progress_current ?? 0) / trophy.progress_target)}%"></div></div>`
      : '';
    const counter = `<div style="font-size:0.75em;color:#555;text-align:center;margin-bottom:6px">${idx + 1} / ${trophies.length}</div>`;
    overlay.innerHTML = `
      <button class="trophy-nav trophy-nav--prev" title="Previous">&#8249;</button>
      <div class="tt-panel">
        <button class="tt-close">&times;</button>
        ${counter}
        <div class="trophy-overlay-img">
          ${trophy.image ? `<img src="${trophy.image}" alt="${trophy.name}" class="trophy-overlay-img-src">` : '<span class="trophy-overlay-icon">🏆</span>'}
        </div>
        <div class="tt-dp-name">${trophy.name}</div>
        ${earnedLine}
        <div class="tt-dp-desc">${trophy.description}</div>
        <div style="font-size:0.82em;color:#888;margin-bottom:4px">Condition: ${conditionLabel}${progressText ? ` (${progressText})` : ''}</div>
        ${progressBar}
        ${effectRows ? `<div style="font-size:0.82em;color:#9999a8;margin-bottom:4px;text-transform:uppercase;letter-spacing:.05em">Bonus</div><div class="tt-dp-props">${effectRows}</div>` : ''}
      </div>
      <button class="trophy-nav trophy-nav--next" title="Next">&#8250;</button>
    `;
    overlay.querySelector('.tt-close').addEventListener('click', () => overlay.remove());
    overlay.querySelector('.trophy-nav--prev').addEventListener('click', (e) => { e.stopPropagation(); idx = (idx - 1 + trophies.length) % trophies.length; render(); });
    overlay.querySelector('.trophy-nav--next').addEventListener('click', (e) => { e.stopPropagation(); idx = (idx + 1) % trophies.length; render(); });
  }

  render();

  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

  // Keyboard navigation
  function onKey(e) {
    if (e.key === 'ArrowRight') { idx = (idx + 1) % trophies.length; render(); }
    else if (e.key === 'ArrowLeft') { idx = (idx - 1 + trophies.length) % trophies.length; render(); }
    else if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', onKey); }
  }
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('remove', () => document.removeEventListener('keydown', onKey));

  // Touch swipe
  let _tx = 0;
  overlay.addEventListener('touchstart', (e) => { _tx = e.touches[0].clientX; }, { passive: true });
  overlay.addEventListener('touchend', (e) => {
    const dx = e.changedTouches[0].clientX - _tx;
    if (Math.abs(dx) < 40) return;
    if (dx < 0) idx = (idx + 1) % trophies.length;
    else idx = (idx - 1 + trophies.length) % trophies.length;
    render();
  });
}

function renderEmpiresSection(empires) {
  if (!empires) {
    return `<div class="panel"><div class="panel-header">Known Empires</div><div class="panel-row"><span class="value">Loading…</span></div></div>`;
  }
  if (empires.length === 0) {
    return `<div class="panel"><div class="panel-header">Known Empires</div><div class="panel-row"><span class="value">—</span></div></div>`;
  }

  const selfIdx = empires.findIndex((e) => e.is_self);

  // Show 5 above and below self in the status tile
  const TILE_WINDOW = 5;
  const start = Math.max(0, selfIdx - TILE_WINDOW);
  const end = Math.min(empires.length, selfIdx + TILE_WINDOW + 1);
  const slice = empires.slice(start, end);

  const rows = slice.map((e, i) => _empireRowHtml(e, start + i)).join('');

  return `
    <div class="panel">
      <div class="panel-header">Known Empires <a href="#globalempires" class="badge badge--in-progress" style="margin-left:6px;text-decoration:none;font-weight:normal;">☰</a> <a href="#empirestats" class="badge badge--in-progress" style="margin-left:4px;text-decoration:none;font-weight:normal;">📊</a> <a href="#ranking" class="badge badge--in-progress" style="margin-left:4px;text-decoration:none;font-weight:normal;">🏆</a> <span style="color:#666;font-size:0.8em;font-weight:normal">${empires.length} total</span></div>
      <div id="empires-scroll">
        <div id="empires-rows">${rows}</div>
      </div>
    </div>
  `;
}


function bindEmpiresEvents() {
  const sec = container.querySelector('#empires-section');
  if (!sec) return;

  sec.querySelectorAll('.art-info-trigger').forEach((el) => {
    el.onclick = (e) => { e.stopPropagation(); showIconLegend(); };
  });

  sec.querySelectorAll('.empire-attack-btn').forEach((btn) => {
    btn.onclick = () => {
      st.pendingAttackTarget = { uid: parseInt(btn.dataset.uid, 10), name: btn.dataset.name };
      window.location.hash = '#army';
    };
  });
}

function fmt(n) {
  return fmtNumber(n);
}

export function onLeaderUpdated(cb) { _onLeaderUpdated = cb; }

/**
 * Names of whoever leads the season on pooled culture, strongest first.
 *
 * The server sorts /api/empires with mutually-allied empires pooled into one
 * contiguous block ranked on combined culture, so row 0 leads: a team leads as
 * a unit and all its members are returned, an unallied empire leads alone with
 * a single name whenever it outscores every team.
 * Client-side fallback for `end_rally.culture_leader_names`.
 */
export function getCultureLeaderNames() {
  if (!_empiresData || _empiresData.length === 0) return [];
  const leader = _empiresData[0];
  const groupId = leader.alliance_group_id;
  if (groupId == null) return leader.name ? [leader.name] : [];
  return _empiresData.filter(e => e.alliance_group_id === groupId).map(e => e.name);
}

export default {
  id: 'status',
  title: 'Status',
  init,
  enter,
  leave,
};
