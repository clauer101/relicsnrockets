/**
 * Battle status widget (F21): phase, opponents, elapsed time, next-wave
 * countdown and the "Fight now" button (skip the siege) — the alert card in
 * the HUD overview column (#hud-left), next to the progress card.
 *
 * Clock and countdown come from lib/battle_time.js (shared with the classic view).
 *
 * Phones: the card only shows while the empire is attacked (an army traveling,
 * in siege or in battle) and starts collapsed: icon, the next army as
 * "army (empire)" on the progress bar and "n incoming armies" below it.
 * Expanded it lists every incoming army with its own bar, sorted like the
 * classic dashboard (lib/attacks.js sortIncoming); an army in siege has its own
 * chevron that opens its wave count, first wave and — in siege — "Fight now" (the
 * battle time and next-wave lines are for wider screens).
 * The incoming armies come from the summary (`setIncoming`); wider screens keep
 * the plain card.
 */

import { escHtml, escAttr } from '../../lib/html.js';
import { formatBattleClock, nextWaveText } from '../../lib/battle_time.js';
import { fmtSecs } from '../../lib/format.js';
import { pickWatchedAttack, sortIncoming } from '../../lib/attacks.js';
import { effortPct } from '../../lib/queue_progress.js';
import { icon } from './icons.js';
import { makeCollapsible } from './collapsible.js';
import { loadEmpireNames, peekEmpireName } from '../state/empire_names.js';

const PHASE_LABELS = {
  waiting: 'Waiting…',
  traveling: 'Incoming attack',
  in_siege: 'Under attack',
  in_battle: 'Battle',
  finished: 'Battle complete',
};
/** Phases of an incoming army that mean "we are being attacked". */
const ATTACK_PHASES = new Set(['traveling', 'in_siege', 'in_battle']);
const TICK_MS = 100;

/** Seconds until an incoming army reaches the next stage, or null once the battle runs. */
function secsUntil(a) {
  if (a.phase === 'traveling') return a.eta_seconds;
  if (a.phase === 'in_siege') return a.siege_remaining_seconds;
  return null;
}

/** "Army (Empire)": the army name with the attacking empire in brackets. */
function armyLabel(a) {
  const empire = peekEmpireName(a.attacker_uid);
  const army = a.army_name || '';
  if (army && empire) return `${army} (${empire})`;
  return army || empire || 'Unknown army';
}

/** Share of the current stage (travel, siege) that is over, in percent. */
function stagePct(a, secsLeft) {
  if (a.phase === 'traveling') return effortPct(a.total_eta_seconds, secsLeft);
  if (a.phase === 'in_siege') return effortPct(a.total_siege_seconds, secsLeft);
  return a.phase === 'in_battle' ? 100 : 0;
}

/** "4 waves · first 7× Swordman" (server values), or '' when the army is unknown. */
function wavesText(a) {
  if (!a.wave_count) return '';
  const waves = `${a.wave_count} ${a.wave_count === 1 ? 'wave' : 'waves'}`;
  return a.first_wave ? `${waves} · first ${a.first_wave.critter_count}× ${a.first_wave.critter_name}` : waves;
}

const STAGE_TEXT = { traveling: 'traveling', in_siege: 'siege', in_battle: 'battle' };

export class BattleStatus {
  /**
   * @param {HTMLElement} root
   * @param {{onFightNow:(attackId?:number) => Promise<void>}} opts
   */
  constructor(root, { onFightNow }) {
    this.el = document.createElement('section');
    this.el.className = 'hud-card hud-card--alert battle-status';
    this.el.hidden = true;
    this.el.dataset.attacked = 'false';
    this.el.innerHTML = `
      <div class="hud-card__head">
        <span class="hud-card__icon">${icon('army', { size: 18 })}</span>
        <h2 class="hud-card__title battle-status__phase"></h2>
        <button type="button" class="hud-card__toggle">${icon('chevron', { size: 18 })}</button>
      </div>
      <span class="bar bar--attack"><span class="bar__fill" data-f="bar"></span><span class="bar__label"><span data-f="bar-name"></span></span></span>
      <div class="battle-status__count" data-f="count"></div>
      <div class="hud-card__details">
        <div class="battle-status__row" data-row="attacker"><span class="muted">Attacker</span> <span data-f="attacker"></span></div>
        <div class="battle-status__row" data-row="defender"><span class="muted">Defender</span> <span data-f="defender"></span></div>
        <div class="battle-status__row" data-row="clock"><span class="muted">Time</span> <span data-f="clock"></span></div>
        <div class="battle-status__wave" data-f="wave"></div>
        <ul class="battle-status__armies" data-f="armies"></ul>
        <button type="button" class="btn btn--primary btn--block" data-action="fight" hidden>Fight now</button>
      </div>`;
    root.appendChild(this.el);
    const collapsible = makeCollapsible(this.el);
    // One "Fight now" per army in siege (phones); wider screens keep the single button
    const withDisabled = (btn, attackId) => async () => {
      collapsible.collapse(); // the battle starts: get the card out of the way at once
      btn.disabled = true;
      try {
        await onFightNow(attackId);
      } finally {
        btn.disabled = false;
      }
    };
    const fightBtn = this.el.querySelector('[data-action="fight"]');
    fightBtn.addEventListener('click', () => withDisabled(fightBtn)());
    this.el.querySelector('[data-f="armies"]').addEventListener('click', (e) => {
      const fight = e.target.closest('[data-action="fight-army"]');
      if (fight) withDisabled(fight, Number(fight.dataset.attackId))();
      const toggle = e.target.closest('[data-action="toggle-army"]');
      if (toggle) this._toggleArmy(Number(toggle.dataset.attackId));
    });
    /** Rendered state, set by the battle controller via show(). */
    this.s = null;
    this._timer = null;
    /** Incoming armies from the last summary (spies excluded) and when it arrived. */
    this.incoming = [];
    this.incomingAt = 0;
    /** The army the card follows: a running battle, else the nearest siege/arrival. */
    this.watched = null;
    this._armiesSignature = '';
    /** Armies whose wave details are open (kept across list rebuilds). */
    this._openArmies = new Set();
  }

  /**
   * @param {{phase:string, attackerLabel:string, defenderName:string|null, elapsedMs:number,
   *   elapsedAt:number, timeSinceStartS:number, waveSnapshot:{wave_info:object, receivedAt:number}|null,
   *   canFightNow:boolean, foreign:boolean}} s  foreign: someone else's battle (spectating)
   */
  show(s) {
    this.s = s;
    this.el.hidden = false;
    this.el.querySelector('[data-f="defender"]').textContent = s.defenderName || '';
    this.el.querySelector('[data-row="defender"]').hidden = !s.defenderName;
    this.el.querySelector('[data-action="fight"]').hidden = !s.canFightNow;
    this._renderHead();
    this._tick();
    if (!this._timer) this._timer = setInterval(() => this._tick(), TICK_MS);
  }

  hide() {
    this.el.hidden = true;
    clearInterval(this._timer);
    this._timer = null;
  }

  /**
   * The empire's incoming armies (summary.attacks_incoming), from every summary refresh.
   * @param {object[]} attacks
   */
  setIncoming(attacks) {
    this.incoming = (attacks || []).filter((a) => !a.is_spy && ATTACK_PHASES.has(a.phase));
    this.incomingAt = performance.now();
    const id = pickWatchedAttack(this.incoming);
    this.watched = this.incoming.find((a) => a.attack_id === id) ?? null;

    this._renderArmies();
    this._renderHead();
    this._tick();
    // The summary only has uids: fetch the empire names, then redraw with them
    loadEmpireNames(this.incoming.map((a) => a.attacker_uid)).then(() => {
      this._renderArmies();
      this._renderHead();
    });
  }

  /**
   * One entry with its own bar per incoming army, in classic order. Rebuilt only
   * when armies, their phase or their label change: a rebuild would restart the
   * bars from zero (the summary refresh calls this every 10 s).
   */
  _renderArmies() {
    const armies = sortIncoming(this.incoming);
    const signature = armies.map((a) => `${a.attack_id}:${a.phase}:${armyLabel(a)}:${wavesText(a)}`).join('|');
    if (signature === this._armiesSignature) return;
    this._armiesSignature = signature;
    this.el.querySelector('[data-f="armies"]').innerHTML = armies.map((a) => {
      const waves = wavesText(a);
      const siege = a.phase === 'in_siege';
      return `
      <li class="battle-status__army" data-attack="${a.attack_id}" data-phase="${a.phase}"${this._openArmies.has(a.attack_id) ? ' data-open' : ''}>
        <div class="battle-status__army-line">
          <span class="battle-status__army-name">${escHtml(armyLabel(a))}</span>
          <span class="battle-status__army-stage"><span class="muted">${STAGE_TEXT[a.phase]}</span> <span data-f="army-time"></span></span>
          ${waves || siege ? `<button type="button" class="battle-status__army-toggle" data-action="toggle-army" data-attack-id="${a.attack_id}" aria-expanded="${this._openArmies.has(a.attack_id)}" aria-label="Details of ${escAttr(armyLabel(a))}">${icon('chevron', { size: 16 })}</button>` : ''}
        </div>
        <span class="bar bar--attack"><span class="bar__fill" data-f="army-bar"></span></span>
        <div class="battle-status__army-details">
          ${waves ? `<div class="battle-status__army-waves muted">${escHtml(waves)}</div>` : ''}
          ${siege ? `<button type="button" class="btn btn--sm btn--primary" data-action="fight-army" data-attack-id="${a.attack_id}">Fight now</button>` : ''}
        </div>
      </li>`;
    }).join('');
    this._tick(); // fill the new bars right away, before the first paint
  }

  /** Show or hide the wave details of one army. */
  _toggleArmy(attackId) {
    const open = !this._openArmies.has(attackId);
    if (open) this._openArmies.add(attackId);
    else this._openArmies.delete(attackId);
    const li = this.el.querySelector(`[data-attack="${attackId}"]`);
    li?.toggleAttribute('data-open', open);
    li?.querySelector('[data-action="toggle-army"]')?.setAttribute('aria-expanded', String(open));
  }

  /** Phase title, attacker and the "being attacked" flag (phones show the card only then). */
  _renderHead() {
    const s = this.s;
    this.el.dataset.attacked = String(!!s?.foreign || this.incoming.length > 0);
    this._renderSummaryLine();
    if (!s) return;
    // The socket reports "waiting" while the army still travels: name the summary's phase.
    const phase = s.phase === 'waiting' && this.watched ? this.watched.phase : s.phase;
    this.el.querySelector('.battle-status__phase').textContent = PHASE_LABELS[phase] || phase;
    const attacker = s.attackerLabel || this.watched?.army_name || '–';
    this.el.querySelector('[data-f="attacker"]').innerHTML = escHtml(attacker);
  }

  /** Next army on the collapsed bar, the number of incoming armies below it. */
  _renderSummaryLine() {
    const n = this.incoming.length;
    this.el.querySelector('[data-f="bar-name"]').textContent =
      this.watched ? armyLabel(this.watched) : this.s?.attackerLabel || '';
    this.el.querySelector('[data-f="count"]').textContent = n ? `${n} incoming ${n === 1 ? 'army' : 'armies'}` : '';
  }

  _tick() {
    const now = performance.now();
    const waitedS = (now - this.incomingAt) / 1000;
    const left = (a) => {
      const secs = secsUntil(a);
      return secs == null ? null : Math.max(0, secs - waitedS);
    };

    // Next attacking army: the progress bar of the collapsed card
    const w = this.watched;
    const wLeft = w ? left(w) : null;
    const pct = w ? stagePct(w, wLeft) : this.s?.phase === 'in_battle' ? 100 : 0;
    this.el.querySelector('[data-f="bar"]').style.width = `${pct.toFixed(1)}%`;

    // Every incoming army: time left and its own bar
    for (const li of this.el.querySelectorAll('[data-attack]')) {
      const a = this.incoming.find((x) => x.attack_id === Number(li.dataset.attack));
      if (!a) continue;
      const secs = left(a);
      li.querySelector('[data-f="army-time"]').textContent = secs == null ? '' : fmtSecs(secs);
      li.querySelector('[data-f="army-bar"]').style.width = `${stagePct(a, secs).toFixed(1)}%`;
    }

    const s = this.s;
    if (!s) return;
    const elapsed = s.phase === 'in_battle' || s.phase === 'in_siege' ? s.elapsedMs + (now - s.elapsedAt) : s.elapsedMs;
    this.el.querySelector('[data-f="clock"]').textContent = formatBattleClock(elapsed);
    this.el.querySelector('[data-f="wave"]').textContent = nextWaveText(s.phase, s.waveSnapshot, s.timeSinceStartS, now);
  }
}
