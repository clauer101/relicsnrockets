/**
 * Army Composer view — create and edit armies with critter waves.
 */

import { eventBus } from '../events.js';
import { pageTitle } from '../lib/page_title.js';
import { rest } from '../rest.js';
import { escHtml } from '../lib/html.js';
import { isGameFrozen } from '../lib/game_state.js';
import { showSpyReportOverlay, hideSpyReportOverlay } from '../lib/spy_report_overlay.js';
import { fmtTravelTime } from '../lib/format.js';
import { drawSpriteThumbs } from '../lib/sprite_thumbs.js';
import { loadEmpires, empireName, bindEmpireAutocomplete } from '../lib/empire_autocomplete.js';
import { initWaveDragDrop } from '../lib/wave_drag.js';
import { armyEffectsHtml } from '../lib/army_effects.js';
import {
  MAX_ERA_INDEX, eraOf, activeSpy, armyAttacks, attackStatus, waveTile, pickerOptions, spawnOnDeathText,
} from '../lib/army_model.js';

/** @type {import('../state.js').StateStore} */
let st;
/** @type {HTMLElement} */
let container;
let _unsub = [];
let _etaTicker = null; // interval for live ETA countdown
let _resetScroll = false; // set when navigating here from external context (e.g. attack button)

async function _showArmyEffectsOverlay() {
  document.querySelector('.army-effects-overlay')?.remove();
  const overlay = document.createElement('div');
  overlay.className = 'prod-overlay army-effects-overlay';
  overlay.innerHTML = `<div class="prod-overlay-box"><button class="prod-overlay-close" title="Close">✕</button><div style="color:#888;padding:20px">Loading…</div></div>`;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.classList.contains('prod-overlay-close')) overlay.remove();
  });
  document.body.appendChild(overlay);
  const html = await armyEffectsHtml({ summary: st.summary || {}, items: st.items });
  overlay.querySelector('.prod-overlay-box').innerHTML = `
    <button class="prod-overlay-close" title="Close">✕</button>
    <div style="font-weight:bold;font-size:1.05em;margin-bottom:12px">⚔ Army Effects</div>
    ${html}`;
}

function init(el, _api, _state) {
  container = el;
  st = _state;

  container.innerHTML = `
    <div id="attack-target-banner" style="display:none;margin-bottom:12px;padding:8px 12px;background:rgba(229,57,53,0.15);border:1px solid var(--danger,#e53935);border-radius:var(--radius);color:var(--danger,#e53935);font-weight:bold;"></div>

    <!-- ── Global Target Input (always visible, top) ──── -->
    <div id="global-target-wrap" style="margin-bottom:12px;">
      <div style="display:flex;gap:6px;align-items:center;">
        <div class="empire-ac-wrap" style="position:relative;flex:1;">
          <input type="text" id="global-target-input" class="target-uid-input" placeholder="Target empire…" autocomplete="off" style="width:100%;box-sizing:border-box;padding-right:28px;" />
          <button id="global-target-clear" title="Clear" style="position:absolute;right:4px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;color:#888;font-size:18px;line-height:1;padding:0 2px;">✕</button>
          <div class="empire-ac-dropdown"></div>
        </div>
      </div>
    </div>

    <!-- ── New Army Name Overlay ─────────────────────────── -->
    <div id="new-army-overlay" style="display:none;position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.55);align-items:center;justify-content:center;">
      <div style="background:var(--panel-bg,#1e1e2e);border:1px solid var(--border-color);border-radius:var(--radius,8px);padding:14px 16px;min-width:240px;max-width:90vw;display:flex;flex-direction:column;gap:8px;position:relative;">
        <button id="new-army-close" style="position:absolute;top:6px;right:8px;background:none;border:none;cursor:pointer;color:#888;font-size:16px;line-height:1;">✕</button>
        <div style="font-weight:bold;padding-right:20px;">New Army</div>
        <input type="text" id="new-army-name" placeholder="Name" maxlength="120" style="width:100%;box-sizing:border-box;" />
        <div id="new-army-msg" style="font-size:0.82em;min-height:14px;"></div>
        <button id="new-army-confirm" style="width:100%;">Buy</button>
      </div>
    </div>

    <!-- ── Armies Overview ────────────────────────────── -->
    <div id="army-list" class="army-tiles">
      <div class="empty-state"><div class="empty-icon">⚔</div><p>Loading armies…</p></div>
    </div>

    <!-- ── New Army Tile (bottom) ─────────────────────── -->
    <button id="create-army-btn" style="width:100%;display:flex;align-items:center;justify-content:center;gap:10px;padding:10px 16px;margin-top:12px;border-radius:var(--radius,8px);font-size:13px;font-weight:600;">
      <span>⚔ + New Army</span>
      <span id="army-price-display" style="font-size:10px;opacity:0.7;"></span>
    </button>

    <!-- ── Critter Picker Overlay ──────────────────────── -->
    <div class="tile-overlay" id="critter-overlay" style="display:none;">
      <div class="tile-overlay__content" style="width:min(680px,95vw)">
        <div class="tile-overlay__header">
          <h3>Critter wählen</h3>
          <button class="tile-overlay__close" id="critter-overlay-close">✕</button>
        </div>
        <div class="tile-overlay__body" id="critter-overlay-body"></div>
      </div>
    </div>
  `;

  if (!document.getElementById('dashboard-grid-style')) {
    const s = document.createElement('style');
    s.id = 'dashboard-grid-style';
    s.textContent = `
      .prod-overlay{position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:9999;display:flex;align-items:flex-start;justify-content:center;padding:24px 12px;overflow-y:auto}
      .prod-overlay-box{background:var(--panel-bg,#1e1e1e);border:1px solid var(--border-color,#444);border-radius:8px;width:100%;max-width:480px;padding:16px 18px;position:relative}
      .prod-overlay-close{position:absolute;top:10px;right:12px;background:none;border:none;color:#aaa;font-size:1.4em;cursor:pointer;line-height:1;padding:0}
      .prod-overlay-section{margin-bottom:14px}
      .prod-overlay-title{font-size:0.78em;font-weight:bold;text-transform:uppercase;letter-spacing:.05em;color:#888;margin-bottom:5px;padding-bottom:3px;border-bottom:1px solid var(--border-color,#444)}
      .prod-overlay-section .panel-row .value{color:#ccc}
      .fx-none{color:#555;font-size:0.85em;padding:2px 0}
      .fx-note{color:#666;font-size:0.8em;padding:4px 0 0}
      .fx-total{border-top:1px solid #444;margin-top:6px;padding-top:6px}
      .fx-total .label{color:#ddd;font-weight:bold}
      .prod-overlay-section .fx-total .value{color:#fff;font-weight:bold}
      .prod-overlay-section .value.fx-artifact{color:#FFD700}
      .prod-overlay-section .value.fx-trophy{color:#cd7f32}
      .prod-overlay-section .value.fx-era{color:#87CEEB}
      .prod-overlay-section .value.fx-on{color:#4fc3f7;font-weight:bold}
      .prod-overlay-section .value.fx-off{color:#555;font-weight:bold}
      .fx-h-travel{color:#ffa726}.fx-h-siege{color:#ef9a9a}.fx-h-victory{color:#c9a84c}.fx-h-defeat{color:#e57373}.fx-h-spy{color:#4fc3f7}
      .fx-footnote{font-size:11px;color:#666;border-top:1px solid #333;margin-top:12px;padding-top:10px;line-height:1.6}
      .fx-footnote b{color:#888}
      .wave-tile{transition:transform 0.15s ease;}
      .wave-tile--dragging{opacity:0;pointer-events:none;}
      .wave-tile[draggable="true"]{cursor:grab;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;}
      .wave-tile[draggable="true"]:active{cursor:grabbing;}
    `;
    document.head.appendChild(s);
  }

  const newArmyOverlay = document.getElementById('new-army-overlay');
  container.querySelector('#create-army-btn').addEventListener('click', () => {
    document.getElementById('new-army-name').value = '';
    document.getElementById('new-army-msg').textContent = '';
    newArmyOverlay.style.display = 'flex';
    document.getElementById('new-army-name').focus();
  });
  document.getElementById('new-army-close').addEventListener('click', () => {
    newArmyOverlay.style.display = 'none';
  });
  document.getElementById('new-army-confirm').addEventListener('click', onCreateArmy);
  document.getElementById('new-army-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') onCreateArmy();
    if (e.key === 'Escape') newArmyOverlay.style.display = 'none';
  });
  newArmyOverlay.addEventListener('click', (e) => {
    if (e.target === newArmyOverlay) newArmyOverlay.style.display = 'none';
  });

  // Move fixed overlays to document.body so they're not inside #shell's stacking context
  // (otherwise the rally banner at z-index:99 outside #shell beats them despite z-index:9999)
  document.body.appendChild(container.querySelector('#new-army-overlay'));
  document.body.appendChild(container.querySelector('#critter-overlay'));

  // ── Global target input ─────────────────────────────────────
  const globalTargetInput = container.querySelector('#global-target-input');
  container.querySelector('#global-target-clear').addEventListener('click', () => {
    globalTargetInput.value = '';
  });
  bindEmpireAutocomplete(globalTargetInput, container.querySelector('.empire-ac-dropdown'));

  // Spy attack button is rendered inside #army-list by renderArmies; listener attached there.

  // Bind critter overlay close
  const critterOverlay = document.getElementById('critter-overlay');
  const _closeOverlay = () => critterOverlay.classList.remove('is-open');
  document.getElementById('critter-overlay-close').addEventListener('click', _closeOverlay);
  critterOverlay.addEventListener('click', (e) => {
    if (e.target === critterOverlay) _closeOverlay();
  });
  // Close on Escape
  const _onKeyDown = (e) => {
    if (e.key === 'Escape') _closeOverlay();
  };
  document.addEventListener('keydown', _onKeyDown);
  _unsub.push(() => document.removeEventListener('keydown', _onKeyDown));
}

async function enter() {
  if (!((st.summary?.effects?.enable_army ?? 0) > 0)) {
    pageTitle.set('🗡 Army Composer');
    container.innerHTML = `<div class="empty-state"><div class="empty-icon">🔒</div>
      <p>The Army Composer unlocks as your empire grows.<br>
      Build up your defenses and research military knowledge to unlock it.</p></div>`;
    return;
  }
  pageTitle.set('🗡 Army Composer', {
    id: 'army-effects-btn', title: 'Show army effects', onClick: _showArmyEffectsOverlay,
  });
  // Listen to military data updates (but only for this view)
  _unsub.push(eventBus.on('state:military', renderArmies));
  _unsub.push(eventBus.on('state:military', () => _startEtaTicker()));
  _unsub.push(eventBus.on('state:military', _updateSpyButton));
  _unsub.push(eventBus.on('state:items', () => { if (st.military) renderArmies(st.military); }));
  _unsub.push(eventBus.on('state:summary', updateCreateArmyButton));
  _unsub.push(eventBus.on('server:spy_report', _onSpyReport));

  // Load once on entry
  loadEmpires();
  try {
    await rest.getSummary();
    updateCreateArmyButton();
    await Promise.all([rest.getItems(), rest.getMilitary()]);
    _updateSpyEta();
  } catch (err) {
    if (!err.message.includes('Unauthorized')) console.error('Failed to load military data:', err);
  }

  // Pre-fill target inputs if navigated here from the empire list
  if (st.pendingAttackTarget) {
    const { uid, name } = st.pendingAttackTarget;
    st.pendingAttackTarget = null;
    _resetScroll = true;
    const val = name || String(uid);
    const globalInput = container.querySelector('#global-target-input');
    if (globalInput) globalInput.value = val;
    const banner = container.querySelector('#attack-target-banner');
    if (banner) banner.style.display = 'none';
  } else {
    const banner = container.querySelector('#attack-target-banner');
    if (banner) banner.style.display = 'none';
  }
}

function showMessage(inputElement, text, type = 'error', persistent = false) {
  const msgId = `msg-${Date.now()}`;
  const msgEl = document.createElement('div');
  msgEl.id = msgId;
  msgEl.style.cssText = `
    font-size: 12px;
    padding: 4px 8px;
    margin-top: 8px;
    border-radius: var(--radius);
    color: white;
    text-align: center;
    animation: fadeIn 0.2s;
  `;

  if (type === 'error') {
    msgEl.style.background = 'var(--red, #d32f2f)';
  } else if (type === 'success') {
    msgEl.style.background = 'var(--green, #388e3c)';
  }

  msgEl.textContent = text;

  // Check if this is a wave/critter-related message
  const armyGroup = inputElement.closest('.army-group');
  if (armyGroup) {
    // For wave/critter messages, show under the waves container
    const wavesContainer = armyGroup.querySelector('.waves-container');
    if (wavesContainer) {
      // Remove any existing messages in this army group
      const existingMsg = armyGroup.querySelector('.wave-message-container');
      if (existingMsg) {
        existingMsg.remove();
      }

      // Insert message after waves container
      const messageContainer = document.createElement('div');
      messageContainer.className = 'wave-message-container';
      messageContainer.appendChild(msgEl);
      wavesContainer.parentNode.insertBefore(messageContainer, wavesContainer.nextSibling);
    } else {
      // Fallback to old behavior
      inputElement.parentNode.insertBefore(msgEl, inputElement.nextSibling);
    }
  } else {
    // For non-wave messages (like army creation), use old behavior
    inputElement.parentNode.insertBefore(msgEl, inputElement.nextSibling);
  }

  if (!persistent) {
    setTimeout(() => {
      msgEl.remove();
      // Also remove the container if empty
      const messageContainer = msgEl.closest('.wave-message-container');
      if (messageContainer && !messageContainer.hasChildNodes()) {
        messageContainer.remove();
      }
    }, 3000);
  }
}

function _startEtaTicker() {
  if (_etaTicker) return;
  _etaTicker = setInterval(() => {
    if (isGameFrozen()) return;
    container.querySelectorAll('.eta-live[data-eta-ts]').forEach((el) => {
      const ts = Number(el.dataset.etaTs);
      const remaining = (ts - Date.now()) / 1000;
      const prefix = el.dataset.etaPrefix || 'ETA';
      el.textContent = remaining > 0 ? `${prefix}: ${fmtTravelTime(remaining)}` : 'Arriving…';
    });
  }, 1000);
}

function leave() {
  _unsub.forEach((fn) => fn());
  _unsub = [];
  if (_etaTicker) {
    clearInterval(_etaTicker);
    _etaTicker = null;
  }
  // Hide overlays (they live on document.body across navigations)
  const _newArmyOv = document.getElementById('new-army-overlay');
  if (_newArmyOv) _newArmyOv.style.display = 'none';
  hideSpyReportOverlay();
  const _critterOv = document.getElementById('critter-overlay');
  if (_critterOv) _critterOv.classList.remove('is-open');
}

function updateCreateArmyButton() {
  const armyPrice = st.summary?.army_price || 0;
  const currentGold = st.summary?.resources?.gold || 0;
  const canAfford = currentGold >= armyPrice;
  const btn = container.querySelector('#create-army-btn');
  const priceDisplay = container.querySelector('#army-price-display');
  if (!btn) return;
  priceDisplay.textContent = `💰 ${Math.round(armyPrice)} Gold`;
  priceDisplay.style.color = canAfford ? '' : 'var(--danger)';
  btn.style.opacity = canAfford ? '1' : '0.5';
  btn.title = canAfford
    ? `Armee kaufen (${Math.round(armyPrice)} Gold)`
    : `Nicht genug Gold (${Math.round(armyPrice)} benötigt)`;
}

async function onCreateArmy() {
  const armyPrice = st.summary?.army_price || 0;
  const currentGold = st.summary?.resources?.gold || 0;
  const nameInput = document.getElementById('new-army-name');
  const msgEl = document.getElementById('new-army-msg');
  const name = nameInput.value.trim();

  if (!name) {
    msgEl.textContent = 'Please enter a name';
    msgEl.style.color = 'var(--danger)';
    return;
  }
  if (currentGold < armyPrice) {
    msgEl.textContent = `Not enough gold (${Math.round(armyPrice)} needed)`;
    msgEl.style.color = 'var(--danger)';
    return;
  }

  const confirmBtn = document.getElementById('new-army-confirm');
  confirmBtn.disabled = true;
  try {
    const resp = await rest.createArmy(name);
    if (resp.success) {
      document.getElementById('new-army-overlay').style.display = 'none';
      await rest.getSummary();
      await rest.getMilitary();
    } else {
      msgEl.textContent = `✗ ${resp.error || 'Failed'}`;
      msgEl.style.color = 'var(--danger)';
    }
  } catch (err) {
    console.error('Failed to create army:', err);
    msgEl.textContent = '✗ Network error';
    msgEl.style.color = 'var(--danger)';
  } finally {
    confirmBtn.disabled = false;
  }
}

async function onEditArmyName(e) {
  const btn = e.currentTarget;
  const aid = parseInt(btn.getAttribute('data-aid'), 10);
  const armyGroup = btn.closest('.army-group');
  const nameHeader = armyGroup.querySelector('.army-name-header');
  const nameEl = armyGroup.querySelector('.army-name');
  const currentName = nameEl.textContent;

  // Replace name with input field
  nameHeader.innerHTML = `
    <input type="text" class="army-name-input" data-aid="${aid}" maxlength="120" />
    <button class="army-confirm-btn" data-aid="${aid}" title="Save">✓</button>
    <button class="army-cancel-btn" data-aid="${aid}" title="Cancel">✕</button>
  `;

  const input = nameHeader.querySelector('.army-name-input');
  input.value = currentName;
  const confirmBtn = nameHeader.querySelector('.army-confirm-btn');
  const cancelBtn = nameHeader.querySelector('.army-cancel-btn');

  input.focus();
  input.select();

  const saveChange = async () => {
    const newName = input.value.trim();
    if (newName && newName !== currentName) {
      try {
        await rest.changeArmy(aid, newName);
        await rest.getMilitary();
      } catch (err) {
        console.error('Failed to change army name:', err);
      }
    } else {
      // Cancel: re-render
      await rest.getMilitary();
    }
  };

  const cancelChange = async () => {
    await rest.getMilitary();
  };

  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') saveChange();
    if (ev.key === 'Escape') cancelChange();
  });

  confirmBtn.addEventListener('click', saveChange);
  cancelBtn.addEventListener('click', cancelChange);
}

async function onAddWave(e) {
  const waveTile = e.currentTarget;
  const canAfford = waveTile.getAttribute('data-can-afford') === 'true';

  if (!canAfford) {
    const price = waveTile.getAttribute('data-price') || '0';
    const currentGold = st.summary?.resources?.gold || 0;
    showMessage(
      waveTile,
      `Not enough gold (need ${price}, have ${Math.round(currentGold)})`,
      'error'
    );
    return;
  }

  const armyGroup = waveTile.closest('.army-group');
  const aid = parseInt(armyGroup.getAttribute('data-aid'), 10);

  try {
    const resp = await rest.buyWave(aid);
    if (resp.success) {
      showMessage(waveTile, `✓ Wave added! Cost: ${Math.round(resp.cost)} gold`, 'success');
      // Reload summary to update prices and gold
      await rest.getSummary();
      await rest.getMilitary();
    } else {
      showMessage(waveTile, `✗ ${resp.error || 'Failed to add wave'}`, 'error');
    }
  } catch (err) {
    console.error('Failed to add wave:', err);
    showMessage(waveTile, '✗ Network error', 'error');
  }
}

async function onSetRulerWave(aid, waveIdx, rulerIid) {
  try {
    const resp = await rest.setRulerWave(aid, waveIdx, rulerIid);
    if (resp?.success === false) {
      console.warn('set ruler wave rejected:', resp.error);
      return false;
    }
    await rest.getMilitary();
    return true;
  } catch (err) {
    console.error('Failed to set ruler wave:', err);
    return false;
  }
}

async function onChangeCritter(aid, waveIdx, critterIid, currentRulerIid = null) {
  if (!critterIid) return;
  try {
    // If this wave has a ruler assigned, remove it first before setting a critter
    if (currentRulerIid) {
      await rest.setRulerWave(aid, waveIdx, '');
    }
    const resp = await rest.changeWave(aid, waveIdx, critterIid);
    if (resp?.success === false) {
      console.warn('change critter rejected:', resp.error);
      return;
    }
    await rest.getMilitary();
  } catch (err) {
    console.error('Failed to change critter:', err);
  }
}

/** Re-open the critter picker of a wave from fresh server data (after a purchase). */
async function _refreshCritterOverlay(aid, waveIdx) {
  await Promise.all([rest.getSummary(), rest.getMilitary()]);
  if (document.getElementById('critter-overlay')?.classList.contains('is-open')) _openCritterOverlay(aid, waveIdx);
}

/**
 * Open the critter picker overlay for a specific wave: slot and era purchase,
 * the ruler and all available critters as tiles with server-upgraded stats.
 */
function _openCritterOverlay(aid, waveIdx) {
  const overlay = document.getElementById('critter-overlay');
  const body = document.getElementById('critter-overlay-body');
  if (!overlay || !body) return;

  const opts = pickerOptions({
    armies: st.military?.armies, available: st.military?.available_critters,
    ruler: st.summary?.ruler, rulers: st.items?.rulers, aid, waveIdx,
  });
  const { wave, maxEra, currentRuler } = opts;
  const currentGold = st.summary?.resources?.gold || 0;
  const nextSlotPrice = wave.next_slot_price || 0;
  const nextEraPrice = wave.next_era_price || 0;
  const era = eraOf(maxEra);
  const nextEra = eraOf(maxEra + 1);
  const isMaxEra = maxEra >= MAX_ERA_INDEX;
  const canAffordEra = !isMaxEra && currentGold >= nextEraPrice;
  const canAffordSlot = currentGold >= nextSlotPrice;
  const critterNames = st.items?.critters || {};
  const r = opts.ruler;

  body.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;margin-bottom:14px;">
      <!-- Slots -->
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:rgba(255,255,255,0.04);border:1px solid var(--border);border-radius:var(--radius);flex-wrap:wrap;">
        <div style="min-width:0;">
          <div id="wave-slot-count" style="font-size:18px;font-weight:700;color:var(--accent);line-height:1.1;">${wave.slots || 0}</div>
          <div style="font-size:10px;color:var(--text-dim);margin-top:2px;">Slots · critters per wave</div>
        </div>
        <button id="wave-slot-upgrade-btn"
            style="flex-shrink:0;font-size:11px;padding:4px 10px;background:transparent;color:${canAffordSlot ? 'var(--accent)' : 'var(--danger)'};border:1px solid ${canAffordSlot ? 'var(--accent)' : 'var(--danger)'};border-radius:var(--radius);cursor:${canAffordSlot ? 'pointer' : 'not-allowed'};opacity:${canAffordSlot ? '1' : '0.6'};"
            data-can-afford="${canAffordSlot}" title="${canAffordSlot ? `Add slot (${Math.round(nextSlotPrice)} gold)` : 'Not enough gold'}">
          +1 · 💰${Math.round(nextSlotPrice)}
        </button>
      </div>
      <!-- Era -->
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:rgba(255,255,255,0.04);border:1px solid var(--border);border-radius:var(--radius);flex-wrap:wrap;">
        <div style="min-width:0;">
          <div style="font-size:18px;font-weight:700;color:#c9a84c;line-height:1.1;">${era.roman} <span style="font-size:12px;font-weight:400;color:var(--text-dim);">${era.label}</span></div>
          <div style="font-size:10px;color:var(--text-dim);margin-top:2px;">Max era · unlocks critter types</div>
        </div>
        ${
          isMaxEra
            ? `<span style="font-size:10px;color:var(--text-dim);flex-shrink:0;">Max</span>`
            : `<button id="wave-era-upgrade-btn"
              style="flex-shrink:0;font-size:11px;padding:4px 10px;background:transparent;color:${canAffordEra ? '#c9a84c' : 'var(--danger)'};border:1px solid ${canAffordEra ? '#c9a84c' : 'var(--danger)'};border-radius:var(--radius);cursor:${canAffordEra ? 'pointer' : 'not-allowed'};opacity:${canAffordEra ? '1' : '0.6'};"
              data-can-afford="${canAffordEra}" title="${canAffordEra ? `Unlock ${nextEra.label}` : 'Not enough gold'}">
              ${nextEra.roman} · 💰${Math.round(nextEraPrice)}
            </button>`
        }
      </div>
    </div>
    <div class="critter-picker-grid">
      ${r ? `
        <button class="critter-pick-tile${r.selected ? ' critter-pick-tile--selected' : ''}${r.muted ? ' critter-pick-tile--muted' : ''}"
            data-ruler-pick="${escHtml(r.type)}" ${r.title ? `title="${r.title}"` : ''}>
          <div class="cpt-sprite" style="${r.muted ? 'opacity:0.35;filter:grayscale(1);' : ''}">
            <canvas class="critter-sprite-canvas" data-animation="${escHtml(r.animation)}" width="64" height="64"></canvas>
          </div>
          <div class="cpt-name" style="display:flex;align-items:baseline;gap:4px;overflow:hidden;${r.muted ? 'opacity:0.4;' : ''}">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">👑 ${escHtml(r.name)}</span>
            <span class="era-roman-badge" style="font-size:9px;flex-shrink:0;">Lv.${r.level}</span>
          </div>
          <div class="cpt-stats" style="${r.muted ? 'opacity:0.4;' : ''}">
            ${r.stats ? `
              <span class="cpt-stat cpt-hp" title="Health">❤ ${r.stats.health.toFixed(1)}</span>
              ${r.stats.armour ? `<span class="cpt-stat cpt-arm" title="Armour">🛡 ${r.stats.armour.toFixed(2)}</span>` : ''}
              <span class="cpt-stat cpt-spd" title="Speed">⚡ ${r.stats.speed.toFixed(2)}</span>
            ` : ''}
          </div>
        </button>` : ''}
      ${opts.critters.map(({ critter: c, era: cEra, stats, selected, muted, title }) => {
        const spawn = spawnOnDeathText(c.spawn_on_death, critterNames);
        return `
          <button class="critter-pick-tile${selected ? ' critter-pick-tile--selected' : ''}${muted ? ' critter-pick-tile--muted' : ''}"
              data-iid="${escHtml(c.iid)}" ${title ? `title="${title}"` : ''}>
            <div class="cpt-sprite" style="${muted ? 'opacity:0.35;filter:grayscale(1);' : ''}">
              <canvas class="critter-sprite-canvas" data-iid="${escHtml(c.iid)}" data-sprite="${escHtml(c.sprite || '')}" data-animation="${escHtml(c.animation || '')}" width="64" height="64"></canvas>
            </div>
            <div class="cpt-name" style="display:flex;align-items:baseline;gap:4px;overflow:hidden;${muted ? 'opacity:0.4;' : ''}">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(c.name)}${c.is_boss ? ' 👑' : ''}</span>
              <span class="era-roman-badge" style="font-size:9px;flex-shrink:0;">${cEra.roman}</span>
              ${c.upgrade_level > 0 ? `<span style="font-size:9px;color:#c9a84c;flex-shrink:0;">⬆${c.upgrade_level}</span>` : ''}
            </div>
            <div class="cpt-stats" style="${muted ? 'opacity:0.4;' : ''}">
              <span class="cpt-stat cpt-hp" title="Health">❤ ${(stats.health || 0).toFixed(1)}</span>
              ${stats.armour ? `<span class="cpt-stat cpt-arm" title="Armour">🛡 ${stats.armour.toFixed(2)}</span>` : ''}
              <span class="cpt-stat cpt-spd" title="Speed">⚡ ${(stats.speed || 0).toFixed(2)}</span>
              ${c.slots > 1 ? `<span class="cpt-stat cpt-slots" title="Slot cost">${c.slots} Slots</span>` : ''}
              ${c.time_between_ms ? `<span class="cpt-stat cpt-interval" title="Time between spawns">⏱ ${(c.time_between_ms / 1000).toFixed(1)}s</span>` : ''}
              ${spawn ? `<span class="cpt-stat cpt-spawn" title="Spawns on death">↳ ${escHtml(spawn)}</span>` : ''}
            </div>
          </button>`;
      }).join('')}
    </div>
  `;

  drawSpriteThumbs(body);

  // Slot / era purchase — the overlay re-renders from the refreshed server data
  for (const [id, buy] of [
    ['#wave-slot-upgrade-btn', () => rest.buyCritterSlot(aid, waveIdx)],
    ['#wave-era-upgrade-btn', () => rest.buyWaveEra(aid, waveIdx)],
  ]) {
    const btn = body.querySelector(id);
    btn?.addEventListener('click', async () => {
      if (btn.getAttribute('data-can-afford') !== 'true') return;
      btn.disabled = true;
      const resp = await buy().catch(() => null);
      if (!resp?.success) {
        btn.disabled = false;
        return;
      }
      await _refreshCritterOverlay(aid, waveIdx);
    });
  }

  // Bind tile clicks (muted critters are not selectable)
  body.querySelectorAll('.critter-pick-tile').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.classList.contains('critter-pick-tile--muted')) return;
      const rulerType = btn.dataset.rulerPick;
      overlay.classList.remove('is-open');
      if (rulerType) {
        // Toggle: click selected ruler tile removes it, click unselected assigns it
        await onSetRulerWave(aid, waveIdx, currentRuler === rulerType ? '' : rulerType);
        return;
      }
      await onChangeCritter(aid, waveIdx, btn.dataset.iid, currentRuler);
    });
  });

  overlay.classList.add('is-open');
}

/**
 * Toggle siege corruption for one army. Optimistic: the box has already
 * flipped, so on failure it flips back and the army's error slot explains why.
 */
async function onToggleSiegeCorruption(e) {
  const cb = e.currentTarget;
  const aid = parseInt(cb.getAttribute('data-aid'), 10);
  const enabled = cb.checked;
  const errorEl = cb.closest('.army-group')?.querySelector('.army-attack-error');
  if (errorEl) errorEl.textContent = '';
  cb.disabled = true;
  try {
    const resp = await rest.setArmySiegeCorruption(aid, enabled);
    if (resp && resp.success === false) throw new Error(resp.error || 'Could not save');
    const army = (st.military?.armies || []).find((a) => a.aid === aid);
    if (army) army.siege_corruption_enabled = enabled;
  } catch (err) {
    cb.checked = !enabled;
    if (errorEl) errorEl.textContent = err.message;
  } finally {
    cb.disabled = false;
  }
}

function _setAttackBtnState(btn, state, label2 = '') {
  const errorEl = btn.closest('.army-group')?.querySelector('.army-attack-error');
  btn.disabled = state === 'loading';
  btn.style.opacity = state === 'loading' ? '0.5' : '';
  btn.style.cursor = state === 'loading' ? 'default' : '';
  if (state === 'loading') {
    btn.innerHTML = `<span>⚔ ${label2}</span>`;
  } else {
    btn.innerHTML = `<span>⚔ Attack</span>`;
  }
  if (errorEl) errorEl.textContent = state === 'error' ? label2 : '';
}

function _updateSpyButton() {
  // Button lives inside #army-list (re-rendered each time), so this is a no-op;
  // state is baked in during renderArmies. Only called after manual spy dispatch.
  const btn = container.querySelector('#spy-attack-btn');
  if (!btn) return;
  const statusEl = container.querySelector('#spy-status-msg');

  const activeSpies = (st.military?.attacks_outgoing || []).filter((a) => a.is_spy);
  if (activeSpies.length > 0) {
    const eta = fmtTravelTime(activeSpies[0].eta_seconds);
    btn.disabled = true;
    btn.style.opacity = '0.5';
    btn.style.cursor = 'default';
    btn.innerHTML = `<span>🕵 Dispatched</span><span style="font-size:0.75em;opacity:0.7;">ETA: ${eta}</span>`;
    if (statusEl) statusEl.textContent = '';
  } else {
    btn.disabled = false;
    btn.style.opacity = '';
    btn.style.cursor = '';
    btn.innerHTML = `<span>🕵 Send Spy</span><span id="spy-eta-label" style="font-size:0.75em;opacity:0.7;"></span>`;
    _updateSpyEta();
  }
}

function _updateSpyEta() {
  const travelTime = st.summary?.travel_time_seconds;
  const etaEl = container.querySelector('#spy-eta-label');
  if (etaEl && travelTime) {
    const spyTime = Math.round(travelTime / 2);
    etaEl.textContent = `✈ ${fmtTravelTime(spyTime)}`;
  }
}

async function onSpyAttack() {
  const spyInput = container.querySelector('#global-target-input');
  const spyBtn = container.querySelector('#spy-attack-btn');
  const statusEl = container.querySelector('#spy-status-msg');
  const etaLabel = container.querySelector('#spy-eta-label');
  const query = spyInput.value.trim();

  statusEl.textContent = '';
  if (!query) {
    statusEl.style.color = 'var(--danger, #e53935)';
    statusEl.textContent = 'Please enter a target empire.';
    return;
  }

  spyBtn.disabled = true;
  statusEl.style.color = 'var(--text-dim)';
  statusEl.textContent = 'Resolving target…';

  let targetUid;
  try {
    ({ uid: targetUid } = await rest.resolveEmpire(query));
  } catch (err) {
    spyBtn.disabled = false;
    statusEl.style.color = 'var(--danger, #e53935)';
    statusEl.textContent = err.message.slice(0, 60);
    return;
  }

  statusEl.textContent = 'Dispatching spy…';
  try {
    const resp = await rest.spyAttack(targetUid);
    if (resp.success) {
      const eta = fmtTravelTime(Math.round(resp.eta_seconds));
      etaLabel.textContent = eta ? `ETA: ${eta}` : '';
      spyBtn.innerHTML = `<span>🕵 Dispatched</span><span style="font-size:10px;opacity:0.7;">ETA: ${eta}</span>`;
      statusEl.style.color = 'var(--success, #388e3c)';
      statusEl.textContent = `Spy on the way — report arrives in ${eta}.`;
      setTimeout(() => {
        spyBtn.innerHTML = `<span>🕵 Send Spy</span><span id="spy-eta-label" style="font-size:10px;opacity:0.7;"></span>`;
        spyBtn.disabled = false;
        statusEl.textContent = '';
      }, 5000);
    } else {
      spyBtn.disabled = false;
      statusEl.style.color = 'var(--danger, #e53935)';
      statusEl.textContent = (resp.error || 'Error').slice(0, 60);
    }
  } catch {
    spyBtn.disabled = false;
    statusEl.style.color = 'var(--danger, #e53935)';
    statusEl.textContent = 'Network error.';
  }
}

function _onSpyReport(msg) {
  showSpyReportOverlay(msg);
}

async function onAttackOpponent(e) {
  const btn = e.currentTarget;
  const aid = parseInt(btn.getAttribute('data-aid'), 10);

  const query = (container.querySelector('#global-target-input')?.value.trim()) || '';

  if (!query) {
    _setAttackBtnState(btn, 'error', 'Enter a target empire');
    setTimeout(() => _setAttackBtnState(btn, 'ready'), 2000);
    return;
  }

  _setAttackBtnState(btn, 'loading', 'Searching…');
  let targetUid;
  try {
    ({ uid: targetUid } = await rest.resolveEmpire(query));
  } catch (err) {
    _setAttackBtnState(btn, 'error', err.message);
    setTimeout(() => _setAttackBtnState(btn, 'ready'), 2500);
    return;
  }

  _setAttackBtnState(btn, 'loading', 'Launching…');
  try {
    const resp = await rest.attackOpponent(targetUid, aid);
    if (resp.success) {
      const eta = fmtTravelTime(Math.round(resp.eta_seconds));
      btn.innerHTML = `<span>⚔ Attacking</span><span style="font-size:10px;opacity:0.7;">ETA: ${eta}</span>`;
      btn.disabled = true;
      btn.style.opacity = '0.5';
      btn.style.cursor = 'default';
      await rest.getMilitary();
    } else {
      _setAttackBtnState(btn, 'error', resp.error || 'Attack failed');
      setTimeout(() => _setAttackBtnState(btn, 'ready'), 3000);
    }
  } catch (err) {
    console.error('Failed to launch attack:', err);
    _setAttackBtnState(btn, 'error', 'Network error');
    setTimeout(() => _setAttackBtnState(btn, 'ready'), 2500);
  }
}

/** Spy tile (top of the list); the spy disguises as the first army. */
function _spyTileHtml(armies) {
  const spy = activeSpy(st.military?.attacks_outgoing);
  const travel = st.summary?.travel_time_seconds;
  const travelLabel = travel ? `✈ ${fmtTravelTime(Math.round(travel / 2))}` : '';
  const disguise = armies.length
    ? ` Your spy disguises as "${escHtml(armies[0].name)}".` : '';
  return `
    <div class="army-group" style="margin-bottom:12px;">
      <div class="army-name-header">
        <div class="army-name">🕵 Spy Army</div>
        <button id="spy-attack-btn" class="army-attack-btn" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;line-height:1.2;${spy ? 'opacity:0.5;cursor:default;' : ''}" ${spy ? 'disabled' : ''}>
          ${spy
            ? `<span>🕵 Dispatched</span><span style="font-size:0.75em;opacity:0.7;">ETA: ${fmtTravelTime(spy.eta_seconds)}</span>`
            : `<span>🕵 Send Spy</span><span id="spy-eta-label" style="font-size:0.75em;opacity:0.7;">${travelLabel}</span>`}
        </button>
      </div>
      <p id="spy-army-desc" style="font-size:11px;color:var(--text-dim);margin:0 0 10px;">Sends a spy to the target empire.${disguise} The spy reveals enemy defense information.</p>
      <div id="spy-status-msg" style="font-size:11px;color:var(--text-dim);min-height:14px;"></div>
    </div>
    <div class="army-separator"></div>`;
}

/** Attack button content of an army: its attack/spy status, else "Attack" with the travel time. */
function _attackBtnHtml(real, spy, travelLabel) {
  const twoLine = (line1, line2) =>
    `<span style="display:flex;flex-direction:column;align-items:center;gap:1px;"><span>${line1}</span>${line2}</span>`;
  const statusLines = (atk) => {
    const { countdown } = attackStatus(atk);
    const target = `<span style="font-size:0.75em;opacity:0.7;">→ ${escHtml(empireName(atk.defender_uid))}</span>`;
    if (!countdown) return target;
    const endTs = Date.now() + countdown.seconds * 1000;
    return `${target}<span class="eta-live" data-eta-ts="${endTs}" data-eta-prefix="${countdown.prefix}" style="font-size:0.75em;opacity:0.7;">${countdown.prefix}: ${fmtTravelTime(countdown.seconds)}</span>`;
  };
  const phaseLabel = (atk) => {
    const { label } = attackStatus(atk);
    return label === 'In Siege' ? '🏰 In Siege' : `⚔ ${label}`;
  };
  if (real && spy) return twoLine(`${phaseLabel(real)} · 🕵`, statusLines(real));
  if (spy) return twoLine('🕵 Spy', statusLines(spy));
  if (real) return twoLine(phaseLabel(real), statusLines(real));
  return travelLabel
    ? twoLine('⚔ Attack', `<span style="font-size:0.75em;opacity:0.7;">✈ ${travelLabel}</span>`)
    : '<span>⚔ Attack</span>';
}

function renderArmies(data) {
  const el = container.querySelector('#army-list');
  if (!data) {
    el.innerHTML =
      '<div class="empty-state"><div class="empty-icon">⚔</div><p>No data available</p></div>';
    return;
  }

  // Preserve scroll position before re-render
  const scrollY = window.scrollY;
  const armies = data.armies || [];

  if (armies.length === 0) {
    el.innerHTML = `${_spyTileHtml(armies)}
      <div class="empty-state"><div class="empty-icon">⚔</div><p>No armies yet. Create one below to get started.</p></div>`;
    el.querySelector('#spy-attack-btn')?.addEventListener('click', onSpyAttack);
    return;
  }

  // The toggle only means something while the empire actually has the effect;
  // without it there is nothing to switch off, so the box stays hidden.
  const hasSiegeCorruption = (st.summary?.effects?.enemy_siege_time_modifier || 0) > 0;
  const currentGold = st.summary?.resources?.gold || 0;
  const travelTime = st.summary?.travel_time_seconds;
  const travelLabel = travelTime ? fmtTravelTime(travelTime) : '';
  const tileCtx = {
    available: data.available_critters, sprites: data.critter_sprites,
    rulers: st.items?.rulers, rulerName: st.summary?.ruler?.name,
  };

  el.classList.add('armies-container');
  el.innerHTML = _spyTileHtml(armies) + armies
    .map((a, idx) => {
      const { real, spy } = armyAttacks(st.military?.attacks_outgoing, a);
      const armyInBattle = real?.phase === 'in_battle';
      const btnDisabled = !!real;
      return `
    <div class="army-group" data-aid="${a.aid}" data-in-battle="${armyInBattle}">
      <div class="army-name-header">
        <div class="army-name">${escHtml(a.name)} <span class="army-id"></span></div>
        <button class="army-edit-btn" title="Edit army name" data-aid="${a.aid}">
          <span class="edit-icon">✎</span>
        </button>
        <button class="army-attack-btn" data-aid="${a.aid}" title="Launch attack"
          style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;line-height:1.2;${btnDisabled ? 'opacity:0.5;cursor:default;' : ''}"
          ${btnDisabled ? 'disabled' : ''}>
          ${_attackBtnHtml(real, spy, travelLabel)}
        </button>
      </div>
      ${a.steal_multiplier != null && a.steal_multiplier < 1.0 ? `<div style="font-size:10px;color:#555;margin-top:-4px;margin-bottom:4px;">Trash army factor ${a.steal_multiplier.toFixed(2)}: reduced artifact steal chance</div>` : ''}
      <div class="army-attack-row">
        <div class="army-attack-error" style="font-size:11px;color:var(--danger);min-height:14px;"></div>
      </div>
      <div class="waves-container">
        ${(a.waves || []).map((w, i) => {
          const t = waveTile(w, tileCtx);
          const badge = t.isRuler ? '👑' : t.isBoss ? '★' : (t.hasSprite ? t.count : '');
          return `
            <div class="wave-tile${t.isRuler ? ' wave-tile--ruler' : ''}" data-aid="${a.aid}" data-wave-idx="${i}" data-wave-id="${w.wave_id}">
              <button class="wave-critter-btn" data-aid="${a.aid}" data-wave-idx="${i}" ${armyInBattle ? 'disabled title="Army is in battle"' : ''} style="${armyInBattle ? 'opacity:0.45;cursor:not-allowed;' : ''}">
                <span class="wave-tile__edit-hint">${armyInBattle ? '🔒' : '✎'}</span>
                ${t.hasSprite
                  ? `<canvas class="wave-tile__sprite critter-sprite-canvas" data-iid="${escHtml(w.iid || '')}" data-sprite="${escHtml(t.sprite.sprite || '')}" data-animation="${escHtml(t.sprite.animation || '')}" width="72" height="72"
                        style="image-rendering:pixelated;"></canvas>`
                  : `<div class="wave-tile__no-critter">＋</div>`}
                <div class="wave-tile__count">${badge}</div>
              </button>
              <div class="wave-tile__footer">
                ${t.isRuler
                  ? `<span style="font-size:9px;color:#c9a84c;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;" title="${escHtml(t.rulerName)}">👑 ${escHtml(t.rulerName)}</span>`
                  : `<span class="wave-tile__slots">${w.slots || 0} Slots</span>
                     <span class="wave-tile__era era-roman-badge" title="${t.era.label}" style="font-size:0.75em;">${t.era.roman}</span>`}
              </div>
            </div>`;
        }).join('')}
        ${(() => {
          if (armyInBattle) return '';
          const wp = a.next_wave_price || 0;
          const canAff = currentGold >= wp;
          return `<div class="wave-tile wave-tile-add" data-aid="${a.aid}"
            title="${canAff ? `Add wave (${Math.round(wp)} gold)` : `Not enough gold (${Math.round(wp)} needed)`}"
            style="${canAff ? '' : 'opacity:0.5;cursor:not-allowed;'}"
            data-price="${Math.round(wp)}"
            data-can-afford="${canAff}">
            <div class="wave-tile-plus">+</div>
            <div style="font-size:11px;margin-top:4px;color:${canAff ? 'var(--text)' : 'var(--danger)'};">
              💰 ${Math.round(wp)}
            </div>
          </div>`;
        })()}
      </div>
      ${hasSiegeCorruption ? `
      <label class="army-siege-corruption" title="When off, attacks with this army serve the full siege instead of the shortened one"
        style="display:flex;align-items:center;gap:6px;font-size:11px;color:var(--text-dim,#9999a8);cursor:pointer;margin-top:6px;">
        <input type="checkbox" class="army-siege-corruption-cb" data-aid="${a.aid}"
          ${a.siege_corruption_enabled === false ? '' : 'checked'} style="margin:0;cursor:pointer;" />
        <span>⚔️ Siege corruption</span>
      </label>` : ''}
      ${idx < armies.length - 1 ? '<div class="army-separator"></div>' : ''}
    </div>
  `;
    })
    .join('');

  el.querySelectorAll('.army-edit-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => onEditArmyName(e));
  });
  el.querySelectorAll('.army-siege-corruption-cb').forEach((cb) => {
    cb.addEventListener('change', (e) => onToggleSiegeCorruption(e));
  });
  el.querySelectorAll('.wave-tile-add').forEach((btn) => {
    btn.addEventListener('click', (e) => onAddWave(e));
  });
  el.querySelectorAll('.wave-critter-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      _openCritterOverlay(parseInt(btn.dataset.aid, 10), parseInt(btn.dataset.waveIdx, 10));
    });
  });
  el.querySelector('#spy-attack-btn')?.addEventListener('click', onSpyAttack);
  el.querySelectorAll('.army-attack-btn:not(#spy-attack-btn)').forEach((btn) => {
    btn.addEventListener('click', (e) => onAttackOpponent(e));
  });

  drawSpriteThumbs(el);

  // Drag-and-drop reordering per army (not during active combat)
  el.querySelectorAll('.army-group[data-aid]').forEach((group) => {
    if (group.dataset.inBattle === 'true') return;
    const wavesContainer = group.querySelector('.waves-container');
    if (!wavesContainer) return;
    const aid = parseInt(group.dataset.aid, 10);
    initWaveDragDrop(wavesContainer, {
      tileSelector: '.wave-tile:not(.wave-tile-add)',
      addSelector: '.wave-tile-add',
      lockSelector: '.wave-critter-btn',
      draggingClass: 'wave-tile--dragging',
      onReorder: (ids) => rest.reorderWaves(aid, ids).then(() => rest.getMilitary()),
      onInvalid: () => rest.getMilitary(),
    });
  });

  // Restore scroll position after re-render (skip if we just navigated here externally)
  if (_resetScroll) {
    _resetScroll = false;
    requestAnimationFrame(() => window.scrollTo(0, 0));
  } else {
    requestAnimationFrame(() => window.scrollTo(0, scrollY));
  }

  _updateSpyButton();
}

export default {
  id: 'army',
  title: 'Army Composer',
  init,
  enter,
  leave,
};
