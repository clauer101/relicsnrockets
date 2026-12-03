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
 * The incoming armies come from the summary (`setAttacks`); wider screens keep
 * the plain card.
 *
 * Own attacks (summary.attacks_outgoing) are listed with the incoming armies:
 * "Army → Empire", their own bar, no "Fight now". They also keep the card
 * visible on phones when nobody attacks the empire (neutral instead of alert
 * colors); wider screens still show the card only for a battle.
 */

import { escHtml, escAttr } from '../../lib/html.js';
import { formatBattleClock, nextWaveText } from '../../lib/battle_time.js';
import { fmtSecs } from '../../lib/format.js';
import { pickWatchedAttack, sortIncoming } from '../../lib/attacks.js';
import { effortPct } from '../../lib/queue_progress.js';
import { icon } from './icons.js';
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

/** "Army → Empire": an own attack with the empire it marches on. */
function ownAttackLabel(a) {
  const target = peekEmpireName(a.defender_uid);
  const army = a.army_name || '';
  if (army && target) return `${army} → ${target}`;
  return army || (target ? `→ ${target}` : 'Your army');
}

/** Label of a list entry: `dir` is 'in' (incoming army) or 'out' (own attack). */
function entryLabel(a, dir) {
  return dir === 'out' ? ownAttackLabel(a) : armyLabel(a);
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

const SIEGE_ICON = 'M5 21V8h3V5h2v3h4V5h2v3h3v13zM10 21v-4h4v4';
const TRAVEL_ICON = 'M5 12h14M13 6l6 6-6 6';
const TIMELINE_RANGE_MIN = 180;
const TIMELINE_TICKS = [[0, 'now'], [60, '1h'], [120, '2h'], [180, '3h']];
const STAGE_TEXT = { traveling: 'traveling', in_siege: 'siege', in_battle: 'battle' };

export class BattleStatus {
  /**
   * @param {HTMLElement} root
   * @param {{onFightNow:(attackId?:number) => Promise<void>}} opts
   */
  constructor(root, { onFightNow }) {
    this.el = document.createElement('section');
    this.el.className = 'hud-card--alert battle-status';
    this.el.hidden = true;
    this.el.dataset.attacked = 'false';
    this.el.innerHTML = `
      <div class="hud-card__head">
        <span class="battle-status__dot" aria-hidden="true"></span>
        <h2 class="hud-card__title battle-status__phase"></h2>
        <span class="battle-status__pill" data-f="in-count"></span>
        <span class="battle-status__next" data-f="next-wrap">next in <b data-f="next-in"></b></span>
      </div>
      <div class="battle-status__timeline" data-f="timeline" aria-hidden="true"></div>
      <div class="hud-card__details">
        <div class="battle-status__row" data-row="attacker"><span class="muted">Attacker</span> <span data-f="attacker"></span></div>
        <div class="battle-status__row" data-row="defender"><span class="muted">Defender</span> <span data-f="defender"></span></div>
        <div class="battle-status__row" data-row="clock"><span class="muted">Time</span> <span data-f="clock"></span></div>
        <div class="battle-status__wave" data-f="wave"></div>
        <button type="button" class="btn btn--primary btn--block" data-action="fight" hidden>Fight now</button>
      </div>
      <ul class="battle-status__armies" data-f="armies"></ul>`;
    root.appendChild(this.el);
    // One "Fight now" per army in siege (phones); wider screens keep the single button
    const withDisabled = (btn, attackId) => async () => {
      this.el.dispatchEvent(new CustomEvent('hud:collapse', { bubbles: true })); // the battle starts: fold the overview up at once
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
    /** Showing a battle (set by the controller via show / hide). */
    this._battleShown = false;
    /** Incoming armies and own attacks from the last summary (spies excluded) and when it arrived. */
    this.incoming = [];
    this.outgoing = [];
    this.attacksAt = 0;
    /** The own attack the collapsed bar follows while nobody attacks the empire. */
    this.watchedOut = null;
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
    this._battleShown = true;
    this.el.querySelector('[data-f="defender"]').textContent = s.defenderName || '';
    this.el.querySelector('[data-row="defender"]').hidden = !s.defenderName;
    this.el.querySelector('[data-action="fight"]').hidden = !s.canFightNow;
    this._renderHead();
    this._syncVisibility();
    this._tick();
  }

  hide() {
    this._battleShown = false;
    this.s = null;
    this._renderHead();
    this._syncVisibility();
  }

  /** The card shows for a battle, or (phones) for own attacks; the clock only runs while it shows. */
  _syncVisibility() {
    const visible = this._battleShown || this.outgoing.length > 0;
    this.el.hidden = !visible;
    this.el.dataset.battle = String(this._battleShown);
    if (visible && !this._timer) this._timer = setInterval(() => this._tick(), TICK_MS);
    if (!visible) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  /**
   * The empire's incoming armies and own attacks (summary.attacks_incoming /
   * attacks_outgoing), from every summary refresh.
   * @param {object[]} incoming
   * @param {object[]} [outgoing]
   */
  setAttacks(incoming, outgoing = []) {
    const active = (list) => (list || []).filter((a) => !a.is_spy && ATTACK_PHASES.has(a.phase));
    this.incoming = active(incoming);
    this.outgoing = active(outgoing);
    this.attacksAt = performance.now();
    const id = pickWatchedAttack(this.incoming);
    this.watched = this.incoming.find((a) => a.attack_id === id) ?? null;
    const outId = pickWatchedAttack(this.outgoing);
    this.watchedOut = this.outgoing.find((a) => a.attack_id === outId) ?? null;

    this._renderArmies();
    this._renderHead();
    this._syncVisibility();
    this._tick();
    // The summary only has uids: fetch the empire names (attackers, targets), then redraw with them
    const uids = [...this.incoming.map((a) => a.attacker_uid), ...this.outgoing.map((a) => a.defender_uid)];
    loadEmpireNames(uids).then(() => {
      this._renderArmies();
      this._renderHead();
    });
  }

  /** List entries in display order: incoming armies (classic order), then own attacks. */
  _entries() {
    return [
      ...sortIncoming(this.incoming).map((a) => ({ a, dir: 'in' })),
      ...sortIncoming(this.outgoing).map((a) => ({ a, dir: 'out' })),
    ];
  }

  /**
   * One entry with its own bar per incoming army, in classic order. Rebuilt only
   * when armies, their phase or their label change: a rebuild would restart the
   * bars from zero (the summary refresh calls this every 10 s).
   */
  _renderArmies() {
    const entries = this._entries();
    const signature = entries.map(({ a, dir }) => `${dir}${a.attack_id}:${a.phase}:${entryLabel(a, dir)}:${wavesText(a)}`).join('|');
    if (signature === this._armiesSignature) return;
    this._armiesSignature = signature;
    const armyHtml = ({ a, dir }) => {
      const waves = wavesText(a);
      const label = entryLabel(a, dir);
      const siege = a.phase === 'in_siege' && dir === 'in'; // only our own siege can be ended by us
      return `
      <li class="battle-status__army" data-attack="${a.attack_id}" data-phase="${a.phase}" data-dir="${dir}"${this._openArmies.has(a.attack_id) ? ' data-open' : ''}>
        <div class="battle-status__army-line">
          <svg class="battle-status__army-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="${a.phase === 'in_siege' || a.phase === 'in_battle' ? SIEGE_ICON : TRAVEL_ICON}"/></svg>
          <span class="battle-status__army-name">${escHtml(label)}</span>
          <span class="battle-status__army-phase">${STAGE_TEXT[a.phase]}</span>
          <span class="battle-status__army-time" data-f="army-time"></span>
          ${waves || siege ? `<button type="button" class="battle-status__army-toggle" data-action="toggle-army" data-attack-id="${a.attack_id}" aria-expanded="${this._openArmies.has(a.attack_id)}" aria-label="Details of ${escAttr(label)}">${icon('chevron', { size: 16 })}</button>` : ''}
        </div>
        <span class="battle-status__army-bar"><span data-f="army-bar"></span></span>
        <div class="battle-status__army-details">
          ${waves ? `<div class="battle-status__army-waves muted">${escHtml(waves)}</div>` : ''}
          ${siege ? `<button type="button" class="btn btn--sm btn--primary" data-action="fight-army" data-attack-id="${a.attack_id}">Fight now</button>` : ''}
        </div>
      </li>`;
    };
    // Same card, two sections: incoming armies, then own attacks on a blue background with their own heading
    const incoming = entries.filter((e) => e.dir === 'in');
    const outgoing = entries.filter((e) => e.dir === 'out');
    const group = (title, list, dir) => `
      <li class="battle-status__group battle-status__group--${dir}">
        <h3 class="battle-status__group-title">${title}<span class="battle-status__pill">${list.length}</span></h3>
        <ul class="battle-status__sublist">${list.map(armyHtml).join('')}</ul>
      </li>`;
    this.el.querySelector('[data-f="armies"]').innerHTML = [
      incoming.map(armyHtml).join(''),
      outgoing.length ? group('Your attacks', outgoing, 'out') : '',
    ].join('');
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
    this.el.dataset.attacked = String(!!s?.foreign || this.incoming.length > 0 || this.outgoing.length > 0);
    // Alert colors for a battle or an incoming army; own attacks alone are no alert
    this.el.dataset.mode = s || this.incoming.length ? 'incoming' : 'outgoing';
    this._renderSummaryLine();
    const title = this.el.querySelector('.battle-status__phase');
    if (!s) {
      // No battle socket state (own attacks, or an army still on its way): name what the summary says
      this.el.querySelector('[data-row="defender"]').hidden = true;
      title.textContent = this.watched ? PHASE_LABELS[this.watched.phase] : this.outgoing.length ? 'Your attacks' : '';
      return;
    }
    // The socket reports "waiting" while the army still travels: name the summary's phase.
    const phase = s.phase === 'waiting' && this.watched ? this.watched.phase : s.phase;
    title.textContent = PHASE_LABELS[phase] || phase;
    const attacker = s.attackerLabel || this.watched?.army_name || '–';
    this.el.querySelector('[data-f="attacker"]').innerHTML = escHtml(attacker);
  }

  /** Count pill of the head (incoming armies). */
  _renderSummaryLine() {
    const n = this.incoming.length;
    const pill = this.el.querySelector('[data-f="in-count"]');
    pill.textContent = n ? String(n) : '';
    pill.hidden = !n;
  }

  /** Timeline: the next 3 h, a dot per incoming army (red siege, gold traveling), a blue marker per own attack. */
  _renderTimeline(inLeft, outLeft) {
    const el = this.el.querySelector('[data-f="timeline"]');
    el.hidden = inLeft.length + outLeft.length === 0;
    const x = (secs) => `${(Math.min(secs / 60, TIMELINE_RANGE_MIN) / TIMELINE_RANGE_MIN * 100).toFixed(2)}%`;
    const html = [
      '<span class="tl-track"></span>',
      ...TIMELINE_TICKS.map(([m, label]) => `<span class="tl-tick" style="left:${x(m * 60)}"></span><span class="tl-label" style="left:${x(m * 60)}">${label}</span>`),
      ...inLeft.map(({ a, secs }) => `<span class="tl-dot" data-phase="${a.phase}" style="left:${x(secs)}" title="${escAttr(armyLabel(a))} · ${fmtSecs(secs)}"></span>`),
      ...outLeft.map(({ a, secs }) => `<span class="tl-own" style="left:${x(secs)}" title="${escAttr(ownAttackLabel(a))} · ${fmtSecs(secs)}"></span>`),
    ].join('');
    if (html !== this._timelineHtml) {
      this._timelineHtml = html;
      el.innerHTML = html;
    }
  }

  _tick() {
    const now = performance.now();
    const waitedS = (now - this.attacksAt) / 1000;
    const left = (a) => {
      const secs = secsUntil(a);
      return secs == null ? null : Math.max(0, secs - waitedS);
    };

    // Head: time until the next incoming army; timeline marks; summary for the collapsed strip
    const inLeft = this.incoming.map((a) => ({ a, secs: left(a) })).filter((x) => x.secs != null);
    const outLeft = this.outgoing.map((a) => ({ a, secs: left(a) })).filter((x) => x.secs != null);
    const nextIn = inLeft.length ? Math.min(...inLeft.map((x) => x.secs)) : null;
    const nextOut = outLeft.length ? Math.min(...outLeft.map((x) => x.secs)) : null;
    const nextText = nextIn == null ? '' : fmtSecs(nextIn);
    this.el.querySelector('[data-f="next-in"]').textContent = nextText;
    this.el.querySelector('[data-f="next-wrap"]').hidden = nextIn == null;
    this._renderTimeline(inLeft, outLeft);
    this.el.dispatchEvent(new CustomEvent('hud:attack-summary', {
      bubbles: true,
      detail: { incoming: this.incoming.length, outgoing: this.outgoing.length, nextIn, nextOut },
    }));

    // Every army: time left and its own bar
    for (const li of this.el.querySelectorAll('[data-attack]')) {
      const id = Number(li.dataset.attack);
      const a = this.incoming.find((x) => x.attack_id === id) ?? this.outgoing.find((x) => x.attack_id === id);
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
