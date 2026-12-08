/**
 * Army panel (dock) — the army composer of the Burgfried design (PanelA,
 * "army"): target empire search, spy mission, one card per army with its
 * wave tiles, attack status, rename, siege corruption toggle and wave
 * reordering, plus "+ New Army".
 *
 * Dialogs (center overlays): critter picker per wave (critter / ruler, +slot,
 * wave era), new army name, army effects breakdown.
 *
 * Feature parity with the classic army view (views/army.js); the shared logic
 * lives in lib/army_model.js, lib/empire_autocomplete.js, lib/wave_drag.js,
 * lib/sprite_thumbs.js and lib/army_effects.js. All prices and stats are
 * server values. Not here: the live spy report popup (the 3D app has no
 * WebSocket) — reports show in the classic view.
 */

import { state } from '../../../state.js';
import { rest } from '../../../rest.js';
import { escHtml, escAttr } from '../../../lib/html.js';
import { fmtRes, fmtTravelTime } from '../../../lib/format.js';
import { isGameFrozen } from '../../../lib/game_state.js';
import { drawSpriteThumbs } from '../../../lib/sprite_thumbs.js';
import { loadEmpires, empireName, bindEmpireAutocomplete } from '../../../lib/empire_autocomplete.js';
import { initWaveDragDrop } from '../../../lib/wave_drag.js';
import { armyEffectsHtml } from '../../../lib/army_effects.js';
import {
  MAX_ERA_INDEX, eraOf, activeSpy, armyAttacks, attackStatus, waveTile, pickerOptions, spawnOnDeathText,
} from '../../../lib/army_model.js';
import { icon } from '../icons.js';
import { registerDockPanel, apiCall, onStateEvents, LOADING_HTML, lockedHtml, msgHtml } from './dock_panel.js';

const TICK_MS = 1000;
const ERROR_MS = 3000;

/** Target empire — kept across panel opens. */
let target = '';

/** Pre-fill the target empire (rankings ⚔ shortcut); the panel shows it on its next open. */
export function setArmyTarget(name) {
  target = name;
}

/** @param {import('../overlay_manager.js').OverlayManager} overlays */
export function registerArmyPanel(overlays) {
  registerDockPanel(overlays, 'army', { title: 'Army', mount: (body, params) => mountArmyPanel(body, overlays, params) });
  overlays.register('critter-picker', {
    title: 'Choose critter',
    placement: 'center',
    className: 'overlay--picker',
    mount: (body, params, ctl) => mountCritterPicker(body, params, ctl),
  });
  overlays.register('new-army', {
    title: 'New Army',
    placement: 'center',
    mount: (body, _params, ctl) => mountNewArmy(body, ctl),
  });
  overlays.register('army-effects', {
    title: 'Army Effects',
    placement: 'center',
    className: 'overlay--picker',
    mount(body) {
      body.innerHTML = '<p class="muted">Loading…</p>';
      armyEffectsHtml({ summary: state.summary || {}, items: state.items })
        .then((html) => { body.innerHTML = `<div class="army-fx">${html}</div>`; });
    },
  });
}

const refresh = () => Promise.all([rest.getSummary(), rest.getMilitary()]);

/** Countdown span ticked by the panel timer (data-end = epoch ms). */
const countdownHtml = ({ prefix, seconds }) =>
  `<span data-end="${Date.now() + seconds * 1000}" data-prefix="${prefix}">${prefix} ${fmtTravelTime(seconds)}</span>`;

function mountArmyPanel(body, overlays, { backTo } = {}) {
  /** Army being renamed: {aid, value} */
  let renaming = null;
  /** Per-army error line: aid → text */
  const errors = new Map();
  let spyMsg = { text: '', kind: '' };
  let refetching = false;

  body.classList.add('panel-stack');
  // Opened from another panel (rankings ⚔ button): arrow back to it
  body.innerHTML = `
    ${backTo ? `<button type="button" class="ws-back" data-action="back" aria-label="Back to ${escAttr(backTo)}">
      ${icon('back', { size: 18 })}<span>${escHtml(backTo[0].toUpperCase() + backTo.slice(1))}</span>
    </button>` : ''}
    <div class="army-target">
      ${icon('search', { size: 16 })}
      <label for="army-target" class="sr-only">Target empire</label>
      <input id="army-target" type="text" placeholder="Target empire…" autocomplete="off" value="${escAttr(target)}" />
      <button type="button" class="army-target__clear" aria-label="Clear target">×</button>
      <div class="empire-ac-dropdown army-ac" hidden></div>
    </div>
    <div data-list></div>`;

  body.querySelector('[data-action="back"]')?.addEventListener('click', () => overlays.open(backTo));

  const input = body.querySelector('#army-target');
  input.addEventListener('input', () => { target = input.value; });
  body.querySelector('.army-target__clear').addEventListener('click', () => {
    input.value = target = '';
    input.focus();
  });
  bindEmpireAutocomplete(input, body.querySelector('.army-ac'));
  const list = body.querySelector('[data-list]');

  const flashError = (aid, text) => {
    errors.set(aid, text);
    render();
    setTimeout(() => {
      if (errors.get(aid) !== text) return;
      errors.delete(aid);
      render();
    }, ERROR_MS);
  };

  /** Resolve the target input to an empire uid (throws with a message). */
  const resolveTarget = async () => {
    const query = target.trim();
    if (!query) throw new Error('Enter a target empire');
    return (await rest.resolveEmpire(query)).uid;
  };

  const render = () => {
    const { summary, military } = state;
    if (!summary || !military) {
      list.innerHTML = LOADING_HTML;
      return;
    }
    if (!((summary.effects?.enable_army ?? 0) > 0)) {
      list.innerHTML = lockedHtml('The Army Composer unlocks as your empire grows. Build up your defenses and research military knowledge to unlock it.');
      body.querySelector('.army-target').hidden = true;
      return;
    }
    body.querySelector('.army-target').hidden = false;
    const armies = military.armies || [];
    const outgoing = military.attacks_outgoing || [];
    const gold = summary.resources?.gold || 0;
    const travel = summary.travel_time_seconds;
    const hasSiegeCorruption = (summary.effects?.enemy_siege_time_modifier || 0) > 0;
    const tileCtx = {
      available: military.available_critters, sprites: military.critter_sprites,
      rulers: state.items?.rulers, rulerName: summary.ruler?.name,
    };
    const armyPrice = summary.army_price || 0;

    list.innerHTML = `
      ${spyCardHtml(armies, outgoing, travel, spyMsg)}
      ${armies.length ? armies.map((a) => armyCardHtml(a, {
        outgoing, gold, travel, tileCtx, hasSiegeCorruption, renaming, error: errors.get(a.aid),
      })).join('') : '<p class="muted">No armies yet. Create one below to get started.</p>'}
      <button type="button" class="btn btn--primary army-new" data-action="new-army"${gold < armyPrice ? ' aria-disabled="true"' : ''}>
        <span>+ New Army</span><span class="army-new__price${gold < armyPrice ? ' text-danger' : ''}">${fmtRes(armyPrice)} Gold</span>
      </button>
      <button type="button" class="btn btn--block army-fx-btn" data-action="effects">${icon('info', { size: 16 })} Army effects</button>`;

    drawSpriteThumbs(list);
    bind();
  };

  const bind = () => {
    list.querySelector('[data-action="spy"]')?.addEventListener('click', async (ev) => {
      ev.currentTarget.disabled = true;
      try {
        const uid = await resolveTarget();
        const resp = await apiCall(rest.spyAttack(uid));
        spyMsg = { text: `Spy on the way — report arrives in ${fmtTravelTime(resp.eta_seconds)}.`, kind: 'ok' };
        await rest.getMilitary();
      } catch (err) {
        spyMsg = { text: err.message.slice(0, 80), kind: 'error' };
        render();
      }
    });

    list.querySelectorAll('[data-action="attack"]').forEach((btn) => btn.addEventListener('click', async () => {
      const aid = Number(btn.dataset.aid);
      btn.disabled = true;
      btn.innerHTML = '<span>Launching…</span>';
      try {
        const uid = await resolveTarget();
        await apiCall(rest.attackOpponent(uid, aid));
        await rest.getMilitary();
      } catch (err) {
        flashError(aid, err.message);
      }
    }));

    list.querySelectorAll('[data-action="rename"]').forEach((btn) => btn.addEventListener('click', () => {
      const army = state.military.armies.find((a) => a.aid === Number(btn.dataset.aid));
      renaming = { aid: army.aid, value: army.name };
      render();
    }));
    const nameInput = list.querySelector('[data-rename-input]');
    if (nameInput) {
      nameInput.focus();
      nameInput.setSelectionRange(nameInput.value.length, nameInput.value.length);
      const save = async () => {
        const { aid, value } = renaming;
        const name = value.trim();
        const army = state.military.armies.find((a) => a.aid === aid);
        renaming = null;
        if (name && name !== army?.name) {
          try {
            await apiCall(rest.changeArmy(aid, name));
            await rest.getMilitary();
            return;
          } catch (err) {
            flashError(aid, err.message);
            return;
          }
        }
        render();
      };
      nameInput.addEventListener('input', () => { renaming.value = nameInput.value; });
      nameInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') save();
        if (ev.key === 'Escape') {
          ev.stopPropagation(); // cancel the rename, keep the panel open
          renaming = null;
          render();
        }
      });
      list.querySelector('[data-action="rename-save"]').addEventListener('click', save);
      list.querySelector('[data-action="rename-cancel"]').addEventListener('click', () => {
        renaming = null;
        render();
      });
    }

    list.querySelectorAll('[data-action="wave"]').forEach((btn) => btn.addEventListener('click', () => {
      overlays.open('critter-picker', { aid: Number(btn.dataset.aid), waveIdx: Number(btn.dataset.waveIdx) });
    }));

    list.querySelectorAll('[data-action="add-wave"]').forEach((btn) => btn.addEventListener('click', async () => {
      const aid = Number(btn.dataset.aid);
      if (btn.getAttribute('aria-disabled') === 'true') {
        flashError(aid, `Not enough gold (need ${btn.dataset.price})`);
        return;
      }
      btn.disabled = true;
      try {
        await apiCall(rest.buyWave(aid));
        await refresh();
      } catch (err) {
        flashError(aid, err.message);
      }
    }));

    list.querySelectorAll('[data-siege-corruption]').forEach((cb) => cb.addEventListener('change', async () => {
      const aid = Number(cb.dataset.aid);
      const enabled = cb.checked;
      cb.disabled = true;
      try {
        await apiCall(rest.setArmySiegeCorruption(aid, enabled));
        const army = state.military.armies.find((a) => a.aid === aid);
        if (army) army.siege_corruption_enabled = enabled;
      } catch (err) {
        cb.checked = !enabled;
        flashError(aid, err.message);
      } finally {
        cb.disabled = false;
      }
    }));

    list.querySelectorAll('.army-card[data-reorder]').forEach((card) => {
      const aid = Number(card.dataset.aid);
      initWaveDragDrop(card.querySelector('.army-units'), {
        tileSelector: '.army-unit[data-wave-id]',
        addSelector: '.army-unit--add',
        lockSelector: '[data-action="wave"]',
        draggingClass: 'army-unit--dragging',
        onReorder: (ids) => rest.reorderWaves(aid, ids).then(() => rest.getMilitary()),
        onInvalid: () => rest.getMilitary(),
      });
    });

    list.querySelector('[data-action="new-army"]').addEventListener('click', () => overlays.open('new-army'));
    list.querySelector('[data-action="effects"]').addEventListener('click', () => overlays.open('army-effects'));
  };

  // Live countdowns; when one runs out the attack changed phase → refetch once
  const tick = () => {
    if (isGameFrozen()) return;
    let expired = false;
    list.querySelectorAll('[data-end]').forEach((el) => {
      const remaining = (Number(el.dataset.end) - Date.now()) / 1000;
      if (remaining > 0) el.textContent = `${el.dataset.prefix} ${fmtTravelTime(remaining)}`;
      else {
        el.textContent = 'Arriving…';
        expired = true;
      }
    });
    if (expired && !refetching) {
      refetching = true;
      rest.getMilitary().catch(() => {}).finally(() => { refetching = false; });
    }
  };

  // Not while a wave is being dragged — the re-render would drop the drag
  const onData = () => {
    if (!list.querySelector('.army-unit--dragging')) render();
  };
  const off = onStateEvents(['state:military', 'state:summary', 'state:items'], onData);
  const timer = setInterval(tick, TICK_MS);
  render();
  loadEmpires().then(render);
  rest.getMilitary().catch(() => {});
  return () => {
    off();
    clearInterval(timer);
  };
}

function spyCardHtml(armies, outgoing, travel, msg) {
  const spy = activeSpy(outgoing);
  const disguise = armies.length ? `Disguised as „${escHtml(armies[0].name)}“. ` : '';
  return `
    <div class="army-spy">
      <span class="army-spy__icon">${icon('eye', { size: 20 })}</span>
      <div class="army-spy__text">
        <span class="army-spy__title">Spy</span>
        <span class="muted">${disguise}Reveals enemy details.</span>
        ${msgHtml(msg.text, { error: msg.kind === 'error' })}
      </div>
      ${spy
        ? `<span class="army-status"><b>Spy → ${escHtml(empireName(spy.defender_uid))}</b>${countdownHtml({ prefix: 'ETA', seconds: spy.eta_seconds })}</span>`
        : `<button type="button" class="btn btn--attack" data-action="spy"><span>Send Spy</span>${travel ? `<small>${fmtTravelTime(Math.round(travel / 2))}</small>` : ''}</button>`}
    </div>`;
}

function armyCardHtml(a, { outgoing, gold, travel, tileCtx, hasSiegeCorruption, renaming, error }) {
  const { real, spy } = armyAttacks(outgoing, a);
  const inBattle = real?.phase === 'in_battle';
  const isRenaming = renaming?.aid === a.aid;

  let status;
  if (real || spy) {
    const atk = real || spy;
    const { label, countdown } = attackStatus(atk);
    const head = real ? `${label}${spy ? ' · Spy' : ''}` : 'Spy';
    status = `<span class="army-status"><b>${head} → ${escHtml(empireName(atk.defender_uid))}</b>${countdown ? countdownHtml(countdown) : ''}</span>`;
  } else {
    status = `<button type="button" class="btn btn--attack" data-action="attack" data-aid="${a.aid}"><span>Attack</span>${travel ? `<small>${fmtTravelTime(travel)}</small>` : ''}</button>`;
  }

  const head = isRenaming ? `
      <label for="army-rename-${a.aid}" class="sr-only">Army name</label>
      <input id="army-rename-${a.aid}" class="army-rename" data-rename-input maxlength="120" value="${escAttr(renaming.value)}" />
      <button type="button" class="army-icon-btn" data-action="rename-save" aria-label="Save name">✓</button>
      <button type="button" class="army-icon-btn" data-action="rename-cancel" aria-label="Cancel rename">×</button>` : `
      <span class="army-card__name">${escHtml(a.name)}</span>
      <button type="button" class="army-icon-btn" data-action="rename" data-aid="${a.aid}" aria-label="Rename army">${icon('pencil', { size: 12 })}</button>`;

  const units = (a.waves || []).map((w, i) => {
    const t = waveTile(w, tileCtx);
    const badge = t.isRuler ? '♛' : t.isBoss ? '★' : (t.hasSprite ? t.count : '');
    const label = t.isRuler ? `Ruler ${t.rulerName}` : `${t.critter?.name || w.iid || 'Empty wave'}, ${w.slots || 0} slots, era ${t.era.roman}`;
    return `
      <button type="button" class="army-unit${t.isRuler ? ' army-unit--ruler' : ''}" data-action="wave"
          data-aid="${a.aid}" data-wave-idx="${i}" data-wave-id="${w.wave_id}"
          aria-label="Wave ${i + 1}: ${escAttr(label)}"${inBattle ? ' disabled title="Army is in battle"' : ''}>
        <span class="army-unit__sprite">${t.hasSprite
          ? `<canvas class="critter-sprite-canvas" data-iid="${escAttr(w.iid || '')}" data-sprite="${escAttr(t.sprite.sprite || '')}" data-animation="${escAttr(t.sprite.animation || '')}"></canvas>`
          : '<span class="army-unit__empty">+</span>'}</span>
        <span class="army-unit__badge">${badge}</span>
        <span class="army-unit__foot">${t.isRuler
          ? `<span class="army-unit__ruler">${escHtml(t.rulerName)}</span>`
          : `<span>${w.slots || 0} slots</span><b title="${escAttr(t.era.label)}">${t.era.roman}</b>`}</span>
      </button>`;
  }).join('');

  const wp = a.next_wave_price || 0;
  const canAdd = gold >= wp;
  const add = inBattle ? '' : `
      <button type="button" class="army-unit army-unit--add" data-action="add-wave" data-aid="${a.aid}" data-price="${fmtRes(wp)}"
          aria-label="Add wave (${fmtRes(wp)} gold)"${canAdd ? '' : ' aria-disabled="true"'}>
        <span class="army-unit__plus">+</span><span class="army-unit__price${canAdd ? '' : ' text-danger'}">${fmtRes(wp)}</span>
      </button>`;

  return `
    <div class="army-card" data-aid="${a.aid}"${inBattle ? '' : ' data-reorder'}>
      <div class="army-card__head">${head}<span class="army-card__spacer"></span>${status}</div>
      ${a.steal_multiplier != null && a.steal_multiplier < 1.0
        ? `<p class="army-note">Trash army factor ${a.steal_multiplier.toFixed(2)}: reduced artifact steal chance</p>` : ''}
      <div class="army-units">${units}${add}</div>
      ${hasSiegeCorruption ? `
      <label class="check army-siege" title="When off, attacks with this army serve the full siege instead of the shortened one">
        <input type="checkbox" data-siege-corruption data-aid="${a.aid}"${a.siege_corruption_enabled === false ? '' : ' checked'} /> Siege corruption
      </label>` : ''}
      ${msgHtml(error)}
    </div>`;
}

/** Critter picker for one wave: +slot, wave era, ruler and critters. */
function mountCritterPicker(body, { aid, waveIdx }, ctl) {
  let busy = false;
  let msg = '';

  const render = () => {
    const { summary, military } = state;
    const opts = pickerOptions({
      armies: military?.armies, available: military?.available_critters,
      ruler: summary?.ruler, rulers: state.items?.rulers, aid, waveIdx,
    });
    const { wave, maxEra, currentRuler } = opts;
    if (!wave.wave_id) {
      ctl.close(); // wave gone (army changed elsewhere)
      return;
    }
    const gold = summary?.resources?.gold || 0;
    const era = eraOf(maxEra);
    const nextEra = eraOf(maxEra + 1);
    const isMaxEra = maxEra >= MAX_ERA_INDEX;
    const canSlot = gold >= (wave.next_slot_price || 0);
    const canEra = !isMaxEra && gold >= (wave.next_era_price || 0);
    const names = state.items?.critters || {};
    ctl.setTitle(`Wave ${waveIdx + 1} · choose critter`);

    const r = opts.ruler;
    const statsHtml = (s) => s ? `
      <span title="Health">❤ ${(s.health || 0).toFixed(1)}</span>
      ${s.armour ? `<span title="Armour">🛡 ${s.armour.toFixed(2)}</span>` : ''}
      <span title="Speed">⚡ ${(s.speed || 0).toFixed(2)}</span>` : '';

    body.innerHTML = `
      <div class="picker-buy">
        <div class="picker-buy__box">
          <div><b class="picker-buy__val">${wave.slots || 0}</b><span class="muted">Slots · critters per wave</span></div>
          <button type="button" class="btn btn--sm" data-buy="slot"${canSlot && !busy ? '' : ' disabled'}
            title="${canSlot ? 'Add slot' : 'Not enough gold'}">+1 · ${icon('gold', { size: 13 })} ${fmtRes(wave.next_slot_price || 0)}</button>
        </div>
        <div class="picker-buy__box">
          <div><b class="picker-buy__val picker-buy__val--era">${era.roman}</b><span class="muted">${escHtml(era.label)} · max era, unlocks critter types</span></div>
          ${isMaxEra ? '<span class="muted">Max</span>' : `
          <button type="button" class="btn btn--sm" data-buy="era"${canEra && !busy ? '' : ' disabled'}
            title="${canEra ? `Unlock ${escAttr(nextEra.label)}` : 'Not enough gold'}">${nextEra.roman} · ${icon('gold', { size: 13 })} ${fmtRes(wave.next_era_price || 0)}</button>`}
        </div>
      </div>
      ${msgHtml(msg)}
      <div class="picker-grid">
        ${r ? `
        <button type="button" class="picker-tile picker-tile--ruler${r.selected ? ' is-selected' : ''}" data-ruler="${escAttr(r.type)}"
            ${r.muted ? 'disabled' : ''} title="${escAttr(r.title)}">
          <span class="picker-tile__sprite"><canvas class="critter-sprite-canvas" data-animation="${escAttr(r.animation)}"></canvas></span>
          <span class="picker-tile__name"><span>♛ ${escHtml(r.name)}</span><span class="era-badge">Lv ${r.level}</span></span>
          <span class="picker-tile__stats">${statsHtml(r.stats)}</span>
        </button>` : ''}
        ${opts.critters.map(({ critter: c, era: cEra, stats, selected, muted, title }) => {
          const spawn = spawnOnDeathText(c.spawn_on_death, names);
          return `
          <button type="button" class="picker-tile${selected ? ' is-selected' : ''}" data-iid="${escAttr(c.iid)}"
              ${muted ? 'disabled' : ''} title="${escAttr(title)}">
            <span class="picker-tile__sprite"><canvas class="critter-sprite-canvas" data-iid="${escAttr(c.iid)}" data-sprite="${escAttr(c.sprite || '')}" data-animation="${escAttr(c.animation || '')}"></canvas></span>
            <span class="picker-tile__name"><span>${escHtml(c.name)}${c.is_boss ? ' ★' : ''}</span><span class="era-badge">${cEra.roman}</span>${c.upgrade_level > 0 ? `<span class="upgrade-badge">⬆${c.upgrade_level}</span>` : ''}</span>
            <span class="picker-tile__stats">
              ${statsHtml(stats)}
              ${c.slots > 1 ? `<span title="Slot cost">${c.slots} slots</span>` : ''}
              ${c.time_between_ms ? `<span title="Time between spawns">every ${(c.time_between_ms / 1000).toFixed(1)}s</span>` : ''}
              ${spawn ? `<span title="Spawns on death">↳ ${escHtml(spawn)}</span>` : ''}
            </span>
          </button>`;
        }).join('')}
      </div>`;
    drawSpriteThumbs(body);

    body.querySelectorAll('[data-buy]').forEach((btn) => btn.addEventListener('click', async () => {
      busy = true;
      msg = '';
      render();
      try {
        await apiCall(btn.dataset.buy === 'slot' ? rest.buyCritterSlot(aid, waveIdx) : rest.buyWaveEra(aid, waveIdx));
        await refresh();
      } catch (err) {
        msg = err.message;
      }
      busy = false;
      render();
    }));
    body.querySelector('[data-ruler]')?.addEventListener('click', async (ev) => {
      const type = ev.currentTarget.dataset.ruler;
      ctl.close();
      await apiCall(rest.setRulerWave(aid, waveIdx, currentRuler === type ? '' : type)).catch((err) => console.warn(err));
      await rest.getMilitary();
    });
    body.querySelectorAll('[data-iid]').forEach((btn) => btn.addEventListener('click', async () => {
      ctl.close();
      try {
        // A ruler wave first loses its ruler
        if (currentRuler) await rest.setRulerWave(aid, waveIdx, '');
        await apiCall(rest.changeWave(aid, waveIdx, btn.dataset.iid));
      } catch (err) {
        console.warn('change critter rejected:', err.message);
      }
      await rest.getMilitary();
    }));
  };

  const off = onStateEvents(['state:military'], () => { if (!busy) render(); });
  render();
  return off;
}

function mountNewArmy(body, ctl) {
  const price = state.summary?.army_price || 0;
  body.innerHTML = `
    <form class="army-form">
      <label for="new-army-name">Name</label>
      <input id="new-army-name" type="text" maxlength="120" autocomplete="off" required />
      <p class="overlay-msg" data-msg></p>
      <button type="submit" class="btn btn--primary btn--block">Buy · ${icon('gold', { size: 14 })} ${fmtRes(price)}</button>
    </form>`;
  const form = body.querySelector('form');
  const nameInput = body.querySelector('#new-army-name');
  const msg = body.querySelector('[data-msg]');
  nameInput.focus();
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = nameInput.value.trim();
    const btn = form.querySelector('button');
    if (!name) {
      msg.textContent = 'Please enter a name';
      return;
    }
    if ((state.summary?.resources?.gold || 0) < price) {
      msg.textContent = `Not enough gold (${fmtRes(price)} needed)`;
      return;
    }
    btn.disabled = true;
    try {
      await apiCall(rest.createArmy(name));
      await refresh();
      ctl.close();
    } catch (err) {
      msg.textContent = err.message;
      btn.disabled = false;
    }
  });
}
