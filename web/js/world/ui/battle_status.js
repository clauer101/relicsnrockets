/**
 * Battle status widget (F21): the phase, a timeline and the list of all attacks —
 * the alert card in the HUD overview column (#hud-left), next to the progress card.
 * The list is the only detail view: attacker, defender, clock, next wave and
 * "Fight now" are shown per army there, not in a separate block above it.
 *
 * Phones: the card only shows while the empire is attacked (an army traveling,
 * in siege or in battle) and starts collapsed: icon, the next army as
 * "army (empire)" on the progress bar and "n incoming armies" below it.
 * Expanded it lists every incoming army with its own bar, sorted like the
 * classic dashboard (lib/attacks.js sortIncoming); an army in siege has its own
 * chevron that opens its wave count, first wave and "Fight now".
 * The incoming armies come from the summary (`setAttacks`); wider screens keep
 * the plain card.
 *
 * Own attacks (summary.attacks_outgoing) are listed with the incoming armies:
 * "Army → Empire", their own bar, no "Fight now". They also keep the card
 * visible on phones when nobody attacks the empire (neutral instead of alert
 * colors); wider screens still show the card only for a battle.
 */

import { escHtml, escAttr } from '../../lib/html.js';
import { fmtSecs } from '../../lib/format.js';
import { pickWatchedAttack, sortIncoming } from '../../lib/attacks.js';
import { effortPct } from '../../lib/queue_progress.js';
import { icon } from './icons.js';
import { loadEmpireNames, peekEmpireName } from '../state/empire_names.js';
import { armyColor, peekArmyColor } from './army_colors.js';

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
/** Timeline scales: [range in minutes, labels at each third]. AI armies travel minutes, players hours. */
const TIMELINE_SCALES = [
  [15, ['now', '5m', '10m', '15m']],
  [30, ['now', '10m', '20m', '30m']],
  [60, ['now', '20m', '40m', '1h']],
  [180, ['now', '1h', '2h', '3h']],
];
const STAGE_TEXT = { traveling: 'traveling', in_siege: 'siege', in_battle: 'battle' };

export class BattleStatus {
  /**
   * @param {HTMLElement} root
   * @param {{onFightNow:(attackId?:number) => Promise<boolean>}} opts  resolves false if the battle was not started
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
      <ul class="battle-status__armies" data-f="armies"></ul>`;
    root.appendChild(this.el);
    // One "Fight now" per army in siege (phones); wider screens keep the single button
    const withDisabled = (btn, attackId) => async () => {
      this.el.dispatchEvent(new CustomEvent('hud:collapse', { bubbles: true })); // the battle starts: fold the overview up at once
      // Optimistic: the button is gone at once and only comes back if the server refuses
      this._fightSent.add(attackId);
      btn.style.display = 'none';
      let started = false;
      try {
        started = await onFightNow(attackId);
      } finally {
        if (!started) {
          this._fightSent.delete(attackId);
          // Look it up again: the list may have been rebuilt meanwhile
          const current = this.el.querySelector(`[data-action="fight-army"][data-attack-id="${attackId}"]`);
          if (current) current.style.display = '';
        }
      }
    };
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
    /** Armies whose "Fight now" was sent: no button for them, even after a list rebuild. */
    this._fightSent = new Set();
  }

  /**
   * @param {{phase:string, foreign:boolean}} s  foreign: someone else's battle (spectating)
   */
  show(s) {
    this.s = s;
    this._battleShown = true;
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
      const siegeSvg = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="${SIEGE_ICON}"/></svg>`;
      const waves = wavesText(a);
      const label = entryLabel(a, dir);
      const siege = a.phase === 'in_siege' && dir === 'in'; // only our own siege can be ended by us
      // Own army at a defender's walls or in battle: open the defender's map (classic: same phases)
      const observe = dir === 'out' && (a.phase === 'in_siege' || a.phase === 'in_battle');
      return `
      <li class="battle-status__army" data-attack="${a.attack_id}" data-phase="${a.phase}" data-dir="${dir}"${this._openArmies.has(a.attack_id) ? ' data-open' : ''}>
        <div class="battle-status__army-line">
          <span class="battle-status__army-icon">${a.phase === 'traveling' ? icon('swords', { size: 18 }) : siegeSvg}</span>
          <span class="battle-status__army-name">${escHtml(label)}</span>
          ${dir === 'in' ? '<span class="battle-status__army-color" data-f="army-color" hidden></span>' : ''}
          <span class="battle-status__army-phase">${STAGE_TEXT[a.phase]}</span>
          <span class="battle-status__army-time" data-f="army-time"></span>
          ${observe ? `<a class="battle-status__observe" href="#spectate=${Number(a.defender_uid)}&amp;attack=${Number(a.attack_id)}">Observe</a>` : ''}
          ${waves || siege ? `<button type="button" class="battle-status__army-toggle" data-action="toggle-army" data-attack-id="${a.attack_id}" aria-expanded="${this._openArmies.has(a.attack_id)}" aria-label="Details of ${escAttr(label)}">${icon('chevron', { size: 16 })}</button>` : ''}
        </div>
        <span class="battle-status__army-bar"><span data-f="army-bar"></span></span>
        <div class="battle-status__army-details">
          ${waves ? `<div class="battle-status__army-waves muted">${escHtml(waves)}</div>` : ''}
          ${siege ? `<button type="button" class="btn btn--sm btn--primary" data-action="fight-army" data-attack-id="${a.attack_id}"${this._fightSent.has(a.attack_id) ? ' style="display:none"' : ''}>Fight now</button>` : ''}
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
      title.textContent = this.watched ? PHASE_LABELS[this.watched.phase] : this.outgoing.length ? 'Your attacks' : '';
      return;
    }
    // The socket reports "waiting" while the army still travels: name the summary's phase.
    const phase = s.phase === 'waiting' && this.watched ? this.watched.phase : s.phase;
    // Own empire with no army on its way (e.g. after a battle): say so instead of the battle phase
    const idle = !s.foreign && !this.incoming.length && (phase === 'waiting' || phase === 'finished');
    title.textContent = idle ? 'No armies incoming' : PHASE_LABELS[phase] || phase;
  }

  /** Count pill of the head (incoming armies). */
  _renderSummaryLine() {
    const n = this.incoming.length;
    const pill = this.el.querySelector('[data-f="in-count"]');
    pill.textContent = n ? String(n) : '';
    pill.hidden = !n;
  }

  /**
   * Timeline: a swords badge per incoming army (red siege, gold traveling), a blue marker per own attack.
   * The axis is the shortest scale that holds the latest arrival (at most 3 h).
   */
  _renderTimeline(inLeft, outLeft) {
    const el = this.el.querySelector('[data-f="timeline"]');
    el.hidden = inLeft.length + outLeft.length === 0;
    const latest = Math.max(0, ...[...inLeft, ...outLeft].map((e) => e.secs));
    const [range, labels] = TIMELINE_SCALES.find(([m]) => latest <= m * 60) ?? TIMELINE_SCALES.at(-1);
    const x = (secs) => `${(Math.min(secs / 60 / range, 1) * 100).toFixed(2)}%`;
    const html = [
      '<span class="tl-track"></span>',
      ...labels.map((label, i) => {
        const left = x((i * range * 60) / 3);
        return `<span class="tl-tick" style="left:${left}"></span><span class="tl-label" style="left:${left}">${label}</span>`;
      }),
      // Latest first: the army that arrives next lies on top
      ...[...inLeft].sort((p, q) => q.secs - p.secs).map(({ a, secs }) => `<span class="tl-army" data-phase="${a.phase}" style="left:${x(secs)}" title="${escAttr(armyLabel(a))} · ${fmtSecs(secs)}">${icon('swords', { size: 15 })}</span>`),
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
      // Color patch of a fighting army: the color of its lines on the wave timeline
      const patch = li.querySelector('[data-f="army-color"]');
      if (!patch) continue;
      const color = a.phase === 'in_battle' ? armyColor(id) : peekArmyColor(id);
      patch.hidden = color === undefined;
      if (color !== undefined) patch.dataset.army = color;
    }
  }
}
