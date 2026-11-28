/**
 * Battle status widget (F21): phase, opponents, elapsed time, next-wave
 * countdown and the "Fight now" button (skip the siege) — floating top-left.
 *
 * Clock and countdown come from lib/battle_time.js (shared with the classic view).
 */

import { escHtml } from '../../lib/html.js';
import { formatBattleClock, nextWaveText } from '../../lib/battle_time.js';

const PHASE_LABELS = {
  waiting: 'Waiting…',
  traveling: '🚶 Traveling',
  in_siege: '🛡 Siege',
  in_battle: '⚔ Battle',
  finished: '✓ Complete',
};
const TICK_MS = 100;

export class BattleStatus {
  /**
   * @param {HTMLElement} root
   * @param {{onFightNow:() => Promise<void>}} opts
   */
  constructor(root, { onFightNow }) {
    this.el = document.createElement('section');
    this.el.className = 'battle-status';
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="battle-status__phase"></div>
      <div class="battle-status__row"><span class="muted">Attacker</span> <span data-f="attacker"></span></div>
      <div class="battle-status__row" data-row="defender"><span class="muted">Defender</span> <span data-f="defender"></span></div>
      <div class="battle-status__row"><span class="muted">Time</span> <span data-f="clock"></span></div>
      <div class="battle-status__wave" data-f="wave"></div>
      <button type="button" class="btn btn--primary btn--block" data-action="fight" hidden>⚔ Fight now</button>`;
    root.appendChild(this.el);
    const fightBtn = this.el.querySelector('[data-action="fight"]');
    fightBtn.addEventListener('click', async () => {
      fightBtn.disabled = true;
      try {
        await onFightNow();
      } finally {
        fightBtn.disabled = false;
      }
    });
    /** Rendered state, set by the battle controller via show(). */
    this.s = null;
    this._timer = null;
  }

  /**
   * @param {{phase:string, attackerLabel:string, defenderName:string|null, elapsedMs:number,
   *   elapsedAt:number, timeSinceStartS:number, waveSnapshot:{wave_info:object, receivedAt:number}|null,
   *   canFightNow:boolean}} s
   */
  show(s) {
    this.s = s;
    this.el.hidden = false;
    this.el.querySelector('.battle-status__phase').textContent = PHASE_LABELS[s.phase] || s.phase;
    this.el.querySelector('[data-f="attacker"]').innerHTML = escHtml(s.attackerLabel || '–');
    this.el.querySelector('[data-row="defender"]').hidden = !s.defenderName;
    this.el.querySelector('[data-f="defender"]').textContent = s.defenderName || '';
    this.el.querySelector('[data-action="fight"]').hidden = !s.canFightNow;
    this._tick();
    if (!this._timer) this._timer = setInterval(() => this._tick(), TICK_MS);
  }

  hide() {
    this.el.hidden = true;
    clearInterval(this._timer);
    this._timer = null;
  }

  _tick() {
    const s = this.s;
    if (!s) return;
    const now = performance.now();
    const elapsed = s.phase === 'in_battle' || s.phase === 'in_siege' ? s.elapsedMs + (now - s.elapsedAt) : s.elapsedMs;
    this.el.querySelector('[data-f="clock"]').textContent = formatBattleClock(elapsed);
    this.el.querySelector('[data-f="wave"]').textContent = nextWaveText(s.phase, s.waveSnapshot, s.timeSinceStartS, now);
  }
}
